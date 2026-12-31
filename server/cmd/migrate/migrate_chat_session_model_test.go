package main

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// chatModelScratch is a schema of its own holding only what migration 1109
// touches.
func chatModelScratch(t *testing.T) (*pgxpool.Pool, *pgxpool.Conn) {
	t.Helper()
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		t.Skip("integration test requires Postgres at DATABASE_URL")
	}
	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Fatalf("connect to Postgres: %v", err)
	}
	t.Cleanup(pool.Close)
	schema := "chat_model_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err := pool.Exec(t.Context(), "CREATE SCHEMA "+quoted); err != nil {
		t.Fatalf("create schema: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DROP SCHEMA "+quoted+" CASCADE")
	})
	conn, err := pool.Acquire(t.Context())
	if err != nil {
		t.Fatalf("acquire connection: %v", err)
	}
	t.Cleanup(conn.Release)
	if _, err := conn.Exec(t.Context(), `SELECT set_config('search_path', $1, false)`, schema); err != nil {
		t.Fatalf("set search path: %v", err)
	}
	if _, err := conn.Exec(t.Context(), `
		CREATE TABLE chat_session (id UUID PRIMARY KEY, model_override JSONB);
		CREATE TABLE agent (id UUID PRIMARY KEY, runtime_id UUID);
		CREATE TABLE agent_task_queue (
			id UUID PRIMARY KEY, agent_id UUID NOT NULL, runtime_id UUID, status TEXT NOT NULL,
			context JSONB, error TEXT, failure_reason TEXT, completed_at TIMESTAMPTZ,
			prepare_lease_expires_at TIMESTAMPTZ, cancelled_by_type TEXT, cancelled_by_id UUID, cancelled_by_name TEXT,
			autopilot_run_id UUID
		);
		CREATE TABLE autopilot_run (
			id UUID PRIMARY KEY, issue_id UUID, status TEXT NOT NULL, completed_at TIMESTAMPTZ, failure_reason TEXT
		);
	`); err != nil {
		t.Fatalf("create fixture: %v", err)
	}
	return pool, conn
}

func readChatModelMigration(t *testing.T, direction string) string {
	t.Helper()
	body, err := os.ReadFile("../../migrations/1109_chat_session_model." + direction + ".sql")
	if err != nil {
		t.Fatalf("read migration: %v", err)
	}
	return string(body)
}

// The server before this column only claims a run on its agent's runtime, so a
// run sent elsewhere would stay queued for ever after going back.
func TestChatSessionModelDownCancelsRunsTheOldServerCannotClaim(t *testing.T) {
	t.Parallel()
	_, conn := chatModelScratch(t)
	const agentID, own, chosen = "11111111-1111-1111-1111-111111111111",
		"22222222-2222-2222-2222-222222222222", "33333333-3333-3333-3333-333333333333"
	if _, err := conn.Exec(t.Context(), `INSERT INTO agent VALUES ($1, $2)`, agentID, own); err != nil {
		t.Fatalf("insert agent: %v", err)
	}
	insert := func(status, runtimeID, chosenRuntime string) string {
		id := uuid.NewString()
		if _, err := conn.Exec(t.Context(), `INSERT INTO agent_task_queue (id, agent_id, runtime_id, status, context)
			VALUES ($1, $2, $3, $4, CASE WHEN $5 = '' THEN NULL ELSE jsonb_build_object('chat_model', jsonb_build_object('runtime_id', $5)) END)`,
			id, agentID, runtimeID, status, chosenRuntime); err != nil {
			t.Fatalf("insert run: %v", err)
		}
		return id
	}
	want := map[string]string{
		insert("queued", chosen, chosen):   "cancelled",
		insert("deferred", chosen, chosen): "cancelled",
		insert("queued", own, ""):          "queued",
		// The agent has moved there since: the old server can claim it.
		insert("queued", own, own):          "queued",
		insert("running", chosen, chosen):   "running",
		insert("completed", chosen, chosen): "completed",
	}
	// An automated chat turn waiting on the chosen runtime.
	automation := uuid.NewString()
	turn := insert("queued", chosen, chosen)
	want[turn] = "cancelled"
	if _, err := conn.Exec(t.Context(), `INSERT INTO autopilot_run (id, status) VALUES ($1, 'running')`, automation); err != nil {
		t.Fatalf("insert automation run: %v", err)
	}
	if _, err := conn.Exec(t.Context(), `UPDATE agent_task_queue SET autopilot_run_id = $2 WHERE id = $1`, turn, automation); err != nil {
		t.Fatalf("link automation run: %v", err)
	}
	if _, err := conn.Exec(t.Context(), readChatModelMigration(t, "down")); err != nil {
		t.Fatalf("down migration: %v", err)
	}
	for id, status := range want {
		var got, reason string
		if err := conn.QueryRow(t.Context(), `SELECT status, COALESCE(error, '') FROM agent_task_queue WHERE id = $1`, id).Scan(&got, &reason); err != nil {
			t.Fatalf("read run: %v", err)
		}
		if got != status {
			t.Errorf("run %s is %s, want %s", id, got, status)
		}
		if got == "cancelled" && reason == "" {
			t.Errorf("run %s was cancelled with no reason", id)
		}
	}
	var automationStatus string
	if err := conn.QueryRow(t.Context(), `SELECT status FROM autopilot_run WHERE id = $1`, automation).Scan(&automationStatus); err != nil {
		t.Fatalf("read automation run: %v", err)
	}
	if automationStatus != "failed" {
		t.Errorf("the automation run is %s, want failed", automationStatus)
	}
}

func TestChatSessionModelMigrationGivesUpOnABusyTable(t *testing.T) {
	t.Parallel()
	for _, direction := range []string{"up", "down"} {
		t.Run(direction, func(t *testing.T) {
			pool, conn := chatModelScratch(t)
			var schema string
			if err := conn.QueryRow(t.Context(), `SELECT current_schema()`).Scan(&schema); err != nil {
				t.Fatalf("schema: %v", err)
			}
			reader, err := pool.Begin(t.Context())
			if err != nil {
				t.Fatalf("begin reader: %v", err)
			}
			defer reader.Rollback(context.Background())
			if _, err := reader.Exec(t.Context(), "SELECT 1 FROM "+pgx.Identifier{schema, "chat_session"}.Sanitize()); err != nil {
				t.Fatalf("read: %v", err)
			}
			// Only bounds a migration that would wait for ever.
			ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
			defer cancel()
			_, err = conn.Exec(ctx, readChatModelMigration(t, direction))
			var pgErr *pgconn.PgError
			if !errors.As(err, &pgErr) || pgErr.Code != "55P03" {
				t.Fatalf("migration = %v, want a lock timeout", err)
			}
		})
	}
}

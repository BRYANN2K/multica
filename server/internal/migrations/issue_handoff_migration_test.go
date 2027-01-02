package migrations

import (
	"context"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

const issueHandoffMigrationTestSchema = "issue_handoff_migration_test"

// Up, down and up again, on the tables the migrations alter as they stood.
func TestIssueHandoffMigrationsUpDownUp(t *testing.T) {
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		t.Skip("integration test requires Postgres at DATABASE_URL")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		t.Fatalf("connect to Postgres: %v", err)
	}
	defer pool.Close()
	conn, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatalf("acquire Postgres connection: %v", err)
	}
	defer conn.Release()
	cleanup := func() {
		_, _ = pool.Exec(context.Background(), "DROP SCHEMA IF EXISTS "+issueHandoffMigrationTestSchema+" CASCADE")
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, statement := range []string{
		"CREATE SCHEMA " + issueHandoffMigrationTestSchema,
		"SET search_path = " + issueHandoffMigrationTestSchema,
		"CREATE TABLE project (id UUID NOT NULL, title TEXT NOT NULL)",
		"CREATE TABLE github_pull_request (id UUID NOT NULL)",
		"CREATE TABLE project_resource (id UUID NOT NULL, resource_ref JSONB NOT NULL)",
		"INSERT INTO project VALUES (gen_random_uuid(), 'kept')",
	} {
		if _, err := conn.Exec(ctx, statement); err != nil {
			t.Fatalf("%s: %v", statement, err)
		}
	}

	versions := []string{
		"1121_issue_handoff",
		"1122_issue_handoff_source_index",
		"1123_issue_handoff_target_index",
		"1124_issue_handoff_key_index",
		"1125_project_version_issue_index",
		"1126_project_version_repository_index",
		"1127_version_arrival_pull_request_index",
		"1128_version_arrival_version_index",
	}
	schema := func() string {
		var out string
		if err := conn.QueryRow(ctx, `
SELECT concat_ws(';',
  (SELECT string_agg(table_name || '.' || column_name, ',' ORDER BY table_name, column_name)
     FROM information_schema.columns WHERE table_schema = $1),
  (SELECT string_agg(indexname, ',' ORDER BY indexname) FROM pg_indexes WHERE schemaname = $1),
  (SELECT string_agg(trigger_name, ',' ORDER BY trigger_name) FROM information_schema.triggers WHERE trigger_schema = $1))`,
			issueHandoffMigrationTestSchema).Scan(&out); err != nil {
			t.Fatalf("read schema: %v", err)
		}
		return out
	}
	apply := func(direction string, order []string) {
		for _, version := range order {
			applyMigrationFile(t, ctx, conn.Conn(), version+"."+direction+".sql")
		}
	}
	before := schema()
	apply("up", versions)
	up := schema()
	for _, want := range []string{
		"issue_handoff.dedupe_key", "project_version.road", "version_arrival.content_until",
		"project.version_workflow_id", "project.reopen_forbidden", "github_pull_request.reverts_number",
		"project_resource.release_roads_since", "idx_issue_handoff_key", "uq_version_arrival_pull_request",
		"project_resource_release_roads",
	} {
		if !strings.Contains(up, want) {
			t.Errorf("after up, %s is missing: %s", want, up)
		}
	}
	var forbidden bool
	if err := conn.QueryRow(ctx, "SELECT reopen_forbidden FROM project").Scan(&forbidden); err != nil || forbidden {
		t.Fatalf("an existing project forbids reopening = %v, %v", forbidden, err)
	}

	down := slices.Clone(versions)
	slices.Reverse(down)
	apply("down", down)
	if got := schema(); got != before {
		t.Fatalf("down left %s, want %s", got, before)
	}
	apply("up", versions)
	if got := schema(); got != up {
		t.Fatalf("up again gave %s, want %s", got, up)
	}

	// The roads of a repository are dated when named, and again only when their
	// branches change.
	const road = `{"release_roads":[{"key":"k","branches":[{"branch":"a"},{"branch":"b"}]}]}`
	if _, err := conn.Exec(ctx, "INSERT INTO project_resource (id, resource_ref) VALUES (gen_random_uuid(), '{}')"); err != nil {
		t.Fatal(err)
	}
	since := func() string {
		var at string
		if err := conn.QueryRow(ctx, "SELECT COALESCE(release_roads_since::text, '') FROM project_resource").Scan(&at); err != nil {
			t.Fatal(err)
		}
		return at
	}
	set := func(ref string) string {
		if _, err := conn.Exec(ctx, "UPDATE project_resource SET resource_ref = $1::jsonb", ref); err != nil {
			t.Fatal(err)
		}
		return since()
	}
	if since() != "" {
		t.Fatal("a repository without roads is dated")
	}
	named := set(road)
	if named == "" {
		t.Fatal("naming roads did not date them")
	}
	if got := set(strings.Replace(road, `{"branch":"b"}`, `{"branch":"b","step":"done"}`, 1)); got != named {
		t.Errorf("changing a step dated the roads again: %s, was %s", got, named)
	}
	if got := set(strings.Replace(road, `"b"`, `"c"`, 1)); got == named || got == "" {
		t.Errorf("changing a branch kept the date %s", got)
	}
	if got := set("{}"); got != "" {
		t.Errorf("removing the roads kept the date %s", got)
	}
}

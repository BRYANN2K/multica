package service

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/attribution"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// ChatRunModel is the model a discussion chose, as CreateChatTask copied it onto
// a run (context->'chat_model'). RuntimeID is set only when the run goes to a
// runtime that is not the agent's.
type ChatRunModel struct {
	RuntimeID     string `json:"runtime_id"`
	Provider      string `json:"provider"`
	Model         string `json:"model"`
	ThinkingLevel string `json:"thinking_level"`
	ServiceTier   string `json:"service_tier"`
}

// TaskChatModel reads the discussion's model off a run. ok is false for a run
// that takes the agent's model. A choice holds only on a runtime of its
// Provider: the caller checks that against the runtime the run is on.
func TaskChatModel(taskContext []byte) (model ChatRunModel, ok bool) {
	if len(taskContext) == 0 {
		return ChatRunModel{}, false
	}
	var fields struct {
		ChatModel *ChatRunModel `json:"chat_model"`
	}
	if json.Unmarshal(taskContext, &fields) != nil || fields.ChatModel == nil {
		return ChatRunModel{}, false
	}
	return *fields.ChatModel, true
}

// ChatRunPinned reports a run its discussion sent to a runtime of its own: it is
// claimed there although its agent is bound elsewhere.
func ChatRunPinned(task db.AgentTaskQueue) bool {
	model, ok := TaskChatModel(task.Context)
	return ok && task.RuntimeID.Valid && model.RuntimeID == util.UUIDToString(task.RuntimeID)
}

// SetChatModel stores a discussion's choice, nil to follow the agent again, and
// moves the messages still waiting on a runtime that is not online to it. It
// takes the locks an enqueue takes, so no message is sent and none is claimed
// halfway through.
func (s *TaskService) SetChatModel(ctx context.Context, sessionID pgtype.UUID, override []byte) (db.ChatSession, error) {
	var session db.ChatSession
	var moved []db.AgentTaskQueue
	err := s.runInTx(ctx, func(qtx *db.Queries) error {
		locked, err := qtx.LockChatSessionForEnqueue(ctx, sessionID)
		if err != nil {
			return err
		}
		if _, err := qtx.GetAgentForClaimUpdate(ctx, locked.AgentID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		session, err = qtx.SetChatSessionModel(ctx, db.SetChatSessionModelParams{ID: sessionID, ModelOverride: override})
		if err != nil {
			return err
		}
		moved, err = RerouteWaitingChatRuns(ctx, qtx, sessionID, nil)
		return err
	})
	if err != nil {
		return db.ChatSession{}, err
	}
	s.NotifyChatRunsRerouted(ctx, moved)
	return session, nil
}

// RerouteWaitingChatRuns gives a discussion's waiting runs its current choice,
// in the caller's transaction. goneRuntimeIDs are runtimes about to stop
// answering: runs leave them and none goes to them.
func RerouteWaitingChatRuns(ctx context.Context, qtx *db.Queries, sessionID pgtype.UUID, goneRuntimeIDs []pgtype.UUID) ([]db.AgentTaskQueue, error) {
	if goneRuntimeIDs == nil {
		goneRuntimeIDs = []pgtype.UUID{} // NULL would match no runtime at all.
	}
	return qtx.RerouteWaitingChatRuns(ctx, db.RerouteWaitingChatRunsParams{
		ChatSessionID: sessionID, GoneRuntimeIds: goneRuntimeIDs,
	})
}

// NotifyChatRunsRerouted does for moved runs what an enqueue does once it has
// committed, so their new runtime does not wait for its next poll.
func (s *TaskService) NotifyChatRunsRerouted(ctx context.Context, tasks []db.AgentTaskQueue) {
	for _, task := range tasks {
		if task.Status != "queued" {
			s.NotifyRuntimeMayHaveWork(task.RuntimeID)
			continue
		}
		if task.OriginatorSource.String == string(attribution.SourceDirectHuman) && !task.RetryOfTaskID.Valid {
			s.releaseOwnRun(ctx, attribution.Result{UserID: task.OriginatorUserID, HumanAction: true}, task)
		}
		s.broadcastTaskEvent(ctx, protocol.EventTaskQueued, task)
		if !s.holdUnverifiedRun(ctx, task) {
			s.notifyTaskAvailable(task)
		}
	}
}

// wakeDiscussion wakes the other runtimes a discussion has a message waiting on:
// the run that just ended was holding it back.
func (s *TaskService) wakeDiscussion(task db.AgentTaskQueue) {
	if !task.ChatSessionID.Valid || !task.RuntimeID.Valid {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	runtimeIDs, err := s.Queries.ListOtherRuntimesWaitingInChat(ctx, db.ListOtherRuntimesWaitingInChatParams{
		ChatSessionID: task.ChatSessionID, RuntimeID: task.RuntimeID,
	})
	if err != nil {
		slog.Warn("chat: waking the next message's runtime failed; its next poll finds it",
			"task_id", util.UUIDToString(task.ID), "error", err)
		return
	}
	for _, runtimeID := range runtimeIDs {
		s.notifyRuntimeMayHaveWork(runtimeID, "")
	}
}

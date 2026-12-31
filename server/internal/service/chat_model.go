package service

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// ChatRunModel is the model a discussion chose, as CreateChatTask copied it onto
// a run (context->'chat_model'). RuntimeID is set only when the run goes to a
// runtime that is not the agent's.
type ChatRunModel struct {
	RuntimeID     string `json:"runtime_id"`
	Model         string `json:"model"`
	ThinkingLevel string `json:"thinking_level"`
	ServiceTier   string `json:"service_tier"`
}

// TaskChatModel reads the discussion's model off a run. ok is false for a run
// that takes the agent's model.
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

// pinnedClaimCandidates adds, ahead of the agents' own queues, the discussion
// runs queued for a runtime other than their agent's: a person waits on them.
func (s *TaskService) pinnedClaimCandidates(ctx context.Context, runtimeIDs []pgtype.UUID, rest []db.ListClaimCandidateAgentsRow) ([]db.ListClaimCandidateAgentsRow, error) {
	pinned, err := s.Queries.ListPinnedChatClaimCandidates(ctx, runtimeIDs)
	if err != nil {
		return nil, err
	}
	if len(pinned) == 0 {
		return rest, nil
	}
	out := make([]db.ListClaimCandidateAgentsRow, 0, len(pinned)+len(rest))
	for _, row := range pinned {
		out = append(out, db.ListClaimCandidateAgentsRow{AgentID: row.AgentID, RuntimeID: row.RuntimeID})
	}
	return append(out, rest...), nil
}

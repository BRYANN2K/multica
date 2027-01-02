package service

// A run whose setting says to wait for the plan stays queued with a later
// fire_at and context->'model_wait' (migration 1113): no claim takes it before
// then, and it resolves its model again when one does.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/modelsetting"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

type modelWait struct {
	Until string `json:"until"`
	// Count is how many times in a row this run waited.
	Count int `json:"count"`
}

type taskModelState struct {
	RunModel *struct {
		OnExhausted string                    `json:"on_exhausted"`
		Exhausted   *protocol.ModelsExhausted `json:"exhausted"`
	} `json:"run_model"`
	ModelWait *modelWait `json:"model_wait"`
}

func readTaskModelState(taskContext []byte) taskModelState {
	var state taskModelState
	if len(taskContext) > 0 {
		_ = json.Unmarshal(taskContext, &state)
	}
	return state
}

// TaskModelWaits is how many times in a row a run has waited for a plan.
func TaskModelWaits(taskContext []byte) int {
	if wait := readTaskModelState(taskContext).ModelWait; wait != nil {
		return wait.Count
	}
	return 0
}

// planWait is when a run with no model left is tried again, for one whose
// setting waits and whose plan says when it comes back.
func planWait(taskContext []byte, until *time.Time) (time.Time, []byte, bool) {
	state := readTaskModelState(taskContext)
	if state.RunModel == nil || state.RunModel.OnExhausted != modelsetting.WaitForPlan {
		return time.Time{}, nil, false
	}
	if until == nil && state.RunModel.Exhausted != nil {
		until = state.RunModel.Exhausted.Until
	}
	count := 0
	if state.ModelWait != nil {
		count = state.ModelWait.Count
	}
	at, ok := modelsetting.WaitUntil(until, count, time.Now())
	if !ok {
		return time.Time{}, nil, false
	}
	raw, err := json.Marshal(modelWait{Until: at.UTC().Format(time.RFC3339), Count: count + 1})
	if err != nil {
		return time.Time{}, nil, false
	}
	return at, raw, true
}

// HoldForPlan puts a claimed run that no model could start back in the queue
// until its plan returns. held is false when its setting does not wait, or
// there is nothing to wait for: the run then fails as usual.
func (s *TaskService) HoldForPlan(ctx context.Context, task db.AgentTaskQueue, until *time.Time) (held bool, err error) {
	at, wait, ok := planWait(task.Context, until)
	if !ok {
		return false, nil
	}
	queued, err := s.Queries.HoldClaimedTaskForModel(ctx, db.HoldClaimedTaskForModelParams{
		ID: task.ID, Until: pgtype.Timestamptz{Time: at, Valid: true}, ModelWait: wait,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	slog.Info("run waits for its plan", "task_id", util.UUIDToString(task.ID), "until", at)
	ctx = context.WithoutCancel(ctx)
	s.forgetTaskReclaim(queued)
	s.ReconcileAgentStatus(ctx, queued.AgentID)
	s.broadcastTaskEvent(ctx, protocol.EventTaskQueued, queued)
	// The claim took a slot that work behind this run can use now.
	s.notifyRuntimeMayHaveWork(queued.RuntimeID, "")
	return true, nil
}

// NotifyModelWaitsReleased tells the machines of runs that may be claimed again.
func (s *TaskService) NotifyModelWaitsReleased(ctx context.Context, tasks []db.AgentTaskQueue) {
	for _, task := range tasks {
		s.broadcastTaskEvent(ctx, protocol.EventTaskQueued, task)
		s.notifyTaskAvailable(task)
	}
}

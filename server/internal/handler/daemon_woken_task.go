package handler

import (
	"context"
	"log/slog"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// reportUnclaimedWokenTasks adds to a batch claim's response why each woken
// task it does not carry was left behind. A lookup that fails leaves the field
// out, which tells the daemon nothing is known and it may ask again.
func (h *Handler) reportUnclaimedWokenTasks(ctx context.Context, response map[string]any, woken []string, runtimeIDs []pgtype.UUID, delivered []AgentTaskResponse) {
	if len(woken) == 0 {
		return
	}
	sent := make(map[string]bool, len(delivered))
	for _, task := range delivered {
		sent[task.ID] = true
	}
	ids := make([]pgtype.UUID, 0, len(woken))
	for _, raw := range woken[:min(len(woken), protocol.MaxWokenTaskIDs)] {
		if id, err := util.ParseUUID(raw); err == nil && !sent[util.UUIDToString(id)] {
			ids = append(ids, id)
		}
	}
	unclaimed := []protocol.UnclaimedWokenTask{}
	if len(ids) > 0 {
		// The runtime filter keeps a daemon to tasks on runtimes it may claim.
		rows, err := h.Queries.ExplainUnclaimedTasks(ctx, db.ExplainUnclaimedTasksParams{
			TaskIds:    ids,
			RuntimeIds: runtimeIDs,
		})
		if err != nil {
			slog.Debug("batch claim: woken task lookup failed", "error", err)
			return
		}
		for _, row := range rows {
			task := protocol.UnclaimedWokenTask{TaskID: uuidToString(row.ID), Reason: row.Reason}
			slog.Debug("batch claim: woken task not claimed", "task_id", task.TaskID, "reason", task.Reason)
			unclaimed = append(unclaimed, task)
		}
	}
	response[protocol.ClaimUnclaimedWokenTasksField] = unclaimed
}

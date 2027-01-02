package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"

	"github.com/jackc/pgx/v5"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// autopilotOriginResponse carries lightweight detail-only metadata for issues
// created by an autopilot (origin_type = 'autopilot'). List, board, search, and
// realtime payloads omit it.
type autopilotOriginResponse struct {
	AutopilotID    string `json:"autopilot_id,omitempty"`
	AutopilotTitle string `json:"autopilot_title,omitempty"`
	TriggerSource  string `json:"trigger_source,omitempty"`
	TriggeredAt    string `json:"triggered_at,omitempty"`
	WebhookEvent   string `json:"webhook_event,omitempty"`
	// Severity is that of the finding the task was opened from.
	Severity string `json:"severity,omitempty"`
	// Key and Source are what the finding was reported with.
	Key    string `json:"key,omitempty"`
	Source string `json:"source,omitempty"`
	// Rule is for the agents that read the issue: what must not leave it.
	Rule string `json:"rule,omitempty"`
}

// findingRule is the rule an agent on a task born from a finding works under,
// empty for any other task.
func (h *Handler) findingRule(ctx context.Context, issue db.Issue) string {
	if !issue.OriginType.Valid || issue.OriginType.String != "autopilot" || !issue.OriginID.Valid {
		return ""
	}
	_, err := h.Queries.GetIssueAutopilotFinding(ctx, db.GetIssueAutopilotFindingParams{AutopilotID: issue.OriginID, IssueID: issue.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		return ""
	}
	// Said when in doubt: an agent that never hears it may publish the detail.
	return service.SecurityRule
}

func (h *Handler) issueAutopilotOriginDetail(
	ctx context.Context,
	issue db.Issue,
	hidden projectaccess.Hidden,
) *autopilotOriginResponse {
	if !issue.OriginType.Valid || issue.OriginType.String != "autopilot" {
		return nil
	}

	origin := &autopilotOriginResponse{}

	if issue.OriginID.Valid {
		ap, err := h.Queries.GetAutopilotInWorkspace(ctx, db.GetAutopilotInWorkspaceParams{
			ID:          issue.OriginID,
			WorkspaceID: issue.WorkspaceID,
		})
		if err == nil {
			// Respect private-project visibility: an autopilot moved into a
			// project this viewer cannot see must not leak its title or linkable
			// ID, while the issue itself still folds its autopilot description.
			if hidden.CanSeeProject(ap.ProjectID) {
				origin.AutopilotID = uuidToString(ap.ID)
				origin.AutopilotTitle = ap.Title
			}
		} else if !errors.Is(err, pgx.ErrNoRows) {
			slog.Warn("load issue autopilot origin failed", "issue_id", uuidToString(issue.ID), "error", err)
		}

		run, err := h.Queries.GetLatestAutopilotRunForIssueAttribution(ctx, db.GetLatestAutopilotRunForIssueAttributionParams{
			IssueID:     issue.ID,
			AutopilotID: issue.OriginID,
			WorkspaceID: issue.WorkspaceID,
		})
		if finding, ferr := h.Queries.GetIssueAutopilotFinding(ctx, db.GetIssueAutopilotFindingParams{
			AutopilotID: issue.OriginID, IssueID: issue.ID,
		}); ferr == nil {
			origin.Severity, origin.Key, origin.Source = finding.Severity, finding.Key, finding.Source
			origin.Rule = service.SecurityRule
		} else if !errors.Is(ferr, pgx.ErrNoRows) {
			slog.Warn("load issue finding failed", "issue_id", uuidToString(issue.ID), "error", ferr)
		}
		if err == nil {
			origin.TriggerSource = run.Source
			if run.TriggeredAt.Valid {
				origin.TriggeredAt = timestampToString(run.TriggeredAt)
			}
			if run.Source == "webhook" && len(run.TriggerPayload) > 0 {
				var env struct {
					Event string `json:"event"`
				}
				if json.Unmarshal(run.TriggerPayload, &env) == nil && env.Event != "" {
					origin.WebhookEvent = env.Event
				}
			}
		} else if !errors.Is(err, pgx.ErrNoRows) {
			slog.Warn("load issue autopilot run origin failed", "issue_id", uuidToString(issue.ID), "error", err)
		}
	}

	if origin.TriggeredAt == "" && issue.CreatedAt.Valid {
		origin.TriggeredAt = timestampToString(issue.CreatedAt)
	}

	return origin
}

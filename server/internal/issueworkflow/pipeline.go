// A project's pipeline is a workflow whose steps name child workflows; each
// such step is a studio.
package issueworkflow

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// ErrWorkflowNotAllowed refuses a chosen workflow that is neither the
// project's nor a studio of its pipeline.
var ErrWorkflowNotAllowed = errors.New("workflow_id must be the project's workflow or a studio of its pipeline")

// ChosenWorkflow checks the workflow a caller chose for a new issue of the
// project and returns the override to store on it: invalid when it is the
// project's own workflow, which the issue follows through its project. A
// project that does not exist is left for the caller's own check to report.
func ChosenWorkflow(ctx context.Context, q Querier, workspaceID, projectID, chosen pgtype.UUID) (pgtype.UUID, error) {
	var none pgtype.UUID
	if !projectID.Valid {
		return none, ErrWorkflowNotAllowed
	}
	project, err := q.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: projectID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return none, nil
	}
	if err != nil {
		return none, err
	}
	own, err := ForProjectRow(ctx, q, project)
	if err != nil {
		return none, err
	}
	row, err := q.GetIssueWorkflow(ctx, db.GetIssueWorkflowParams{ID: chosen, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return none, ErrWorkflowNotAllowed
	}
	if err != nil {
		return none, err
	}
	// ForProjectRow falls back to Default for an unset or deleted workflow.
	if chosen == project.WorkflowID || (own.IsDefault && row.IsDefault) {
		return none, nil
	}
	if !project.PipelineWorkflowID.Valid {
		return none, ErrWorkflowNotAllowed
	}
	pipeline, err := q.GetIssueWorkflow(ctx, db.GetIssueWorkflowParams{ID: project.PipelineWorkflowID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return none, ErrWorkflowNotAllowed
	}
	if err != nil {
		return none, err
	}
	def, err := Decode(pipeline)
	if err != nil {
		return none, err
	}
	for _, step := range def.Steps {
		if step.ChildWorkflowID == uuidText(chosen) {
			return chosen, nil
		}
	}
	return none, ErrWorkflowNotAllowed
}

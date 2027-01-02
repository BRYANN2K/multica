package handler

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// An agent may not loosen a person's step by changing what is in force;
// internal/issueworkflow/loosening.go compares. Here are the writes that can.
// Each check runs in the write's transaction, before it.

// codeLoosensPersonStep is the code of an agent's change that would loosen a
// person's step.
const codeLoosensPersonStep = "loosens_person_step"

const (
	remedyDraft     = "save it as a draft for a person to publish (multica workflow update --draft), then stop"
	remedyKeptDraft = "the draft is kept, so leave a comment that asks a person to publish it, then stop"
)

// checkWorkflowEdit is for a new version of a workflow.
func (h *Handler) checkWorkflowEdit(ctx context.Context, q *db.Queries, before, after issueworkflow.Definition, workspaceID pgtype.UUID, moved map[string]string, remedy string) error {
	if !movedByAgent(ctx) {
		return nil
	}
	projects, err := q.ListProjectsFollowingIssueWorkflow(ctx, db.ListProjectsFollowingIssueWorkflowParams{
		WorkspaceID: workspaceID, WorkflowID: before.ID, IsDefault: before.IsDefault,
	})
	if err != nil {
		return err
	}
	// Projects differ here only by who leads them.
	leads := map[string]db.Project{"": {}}
	for _, p := range projects {
		leads[p.LeadType.String+uuidToString(p.LeadID)] = p
	}
	for _, p := range leads {
		err := issueworkflow.CheckLoosening(ctx, q, workspaceID, issueworkflow.InForce{Def: before, Project: p}, issueworkflow.InForce{Def: after, Project: p}, moved)
		if err != nil {
			return withRemedy(err, remedy)
		}
	}
	return nil
}

func withRemedy(err error, remedy string) error {
	var loosens *issueworkflow.LoosensPersonError
	if errors.As(err, &loosens) {
		loosens.Remedy = remedy
	}
	return err
}

// checkWorkflowDelete is for the tasks that follow a workflow of their own:
// without it they follow their project's.
func (h *Handler) checkWorkflowDelete(ctx context.Context, q *db.Queries, row db.IssueWorkflow) error {
	if !movedByAgent(ctx) {
		return nil
	}
	before, err := issueworkflow.Decode(row)
	if err != nil {
		return err
	}
	projects, err := q.ListProjectsFollowingIssueWorkflow(ctx, db.ListProjectsFollowingIssueWorkflowParams{WorkspaceID: row.WorkspaceID, WorkflowID: row.ID})
	if err != nil {
		return err
	}
	for _, p := range projects {
		after, err := issueworkflow.ForProjectRow(ctx, q, p)
		if err != nil {
			return err
		}
		if err := issueworkflow.CheckLoosening(ctx, q, row.WorkspaceID, issueworkflow.InForce{Def: before, Project: p}, issueworkflow.InForce{Def: *after, Project: p}, nil); err != nil {
			return err
		}
	}
	return nil
}

// checkProjectWorkflow is for a project that takes another workflow.
func (h *Handler) checkProjectWorkflow(ctx context.Context, q *db.Queries, project db.Project, target *issueworkflow.Definition, moved map[string]string) error {
	if !movedByAgent(ctx) {
		return nil
	}
	before, err := issueworkflow.ForProjectRow(ctx, q, project)
	if err != nil {
		return err
	}
	if target == nil {
		def, err := issueworkflow.DefaultFor(ctx, q, project.WorkspaceID)
		if err != nil {
			return err
		}
		target = &def
	}
	return issueworkflow.CheckLoosening(ctx, q, project.WorkspaceID, issueworkflow.InForce{Def: *before, Project: project}, issueworkflow.InForce{Def: *target, Project: project}, moved)
}

// pipelineOf is the workflow whose steps name a project's studios, empty
// without one.
func pipelineOf(ctx context.Context, q *db.Queries, workspaceID, id pgtype.UUID) (issueworkflow.Definition, error) {
	if !id.Valid {
		return issueworkflow.Definition{}, nil
	}
	row, err := q.GetIssueWorkflow(ctx, db.GetIssueWorkflowParams{ID: id, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return issueworkflow.Definition{}, nil
	}
	if err != nil {
		return issueworkflow.Definition{}, err
	}
	return issueworkflow.Decode(row)
}

// checkProjectPipeline is for a project that takes another pipeline, or none:
// a studio with a person's step may not go.
func (h *Handler) checkProjectPipeline(ctx context.Context, q *db.Queries, loaded db.Project, pipelineID pgtype.UUID) error {
	if !movedByAgent(ctx) {
		return nil
	}
	project, err := q.LockProjectForWorkflowChange(ctx, db.LockProjectForWorkflowChangeParams{ID: loaded.ID, WorkspaceID: loaded.WorkspaceID})
	if err != nil {
		return err
	}
	before, err := pipelineOf(ctx, q, project.WorkspaceID, project.PipelineWorkflowID)
	if err != nil {
		return err
	}
	after, err := pipelineOf(ctx, q, project.WorkspaceID, pipelineID)
	if err != nil {
		return err
	}
	return issueworkflow.CheckLooseningStudios(ctx, q, project.WorkspaceID, issueworkflow.InForce{Def: before, Project: project}, issueworkflow.InForce{Def: after, Project: project})
}

// checkProjectLead is for a project that gets another lead: a step the lead
// handles is a person's while the lead is one.
func (h *Handler) checkProjectLead(ctx context.Context, q *db.Queries, params db.UpdateProjectParams, workspaceID pgtype.UUID) error {
	if !movedByAgent(ctx) || (!params.LeadTypeSet && !params.LeadIDSet) {
		return nil
	}
	project, err := q.LockProjectForWorkflowChange(ctx, db.LockProjectForWorkflowChangeParams{ID: params.ID, WorkspaceID: workspaceID})
	if err != nil {
		return err
	}
	next := project
	if params.LeadTypeSet {
		next.LeadType = params.LeadType
	}
	if params.LeadIDSet {
		next.LeadID = params.LeadID
	}
	own, err := issueworkflow.ForProjectRow(ctx, q, project)
	if err != nil {
		return err
	}
	defs := []issueworkflow.Definition{*own}
	rows, err := q.ListIssueWorkflowsSetInProject(ctx, db.ListIssueWorkflowsSetInProjectParams{WorkspaceID: workspaceID, ProjectID: project.ID})
	if err != nil {
		return err
	}
	for _, row := range rows {
		def, err := issueworkflow.Decode(row)
		if err != nil {
			return err
		}
		defs = append(defs, def)
	}
	for _, def := range defs {
		if err := issueworkflow.CheckLoosening(ctx, q, workspaceID, issueworkflow.InForce{Def: def, Project: project}, issueworkflow.InForce{Def: def, Project: next}, nil); err != nil {
			return err
		}
	}
	pipeline, err := pipelineOf(ctx, q, workspaceID, project.PipelineWorkflowID)
	if err != nil {
		return err
	}
	return issueworkflow.CheckLooseningStudios(ctx, q, workspaceID, issueworkflow.InForce{Def: pipeline, Project: project}, issueworkflow.InForce{Def: pipeline, Project: next})
}

// checkDefaultLoses is for a status that leaves Default with its archive.
func (h *Handler) checkDefaultLoses(ctx context.Context, q *db.Queries, workspaceID pgtype.UUID, key string) error {
	if !movedByAgent(ctx) {
		return nil
	}
	before, err := issueworkflow.DefaultFor(ctx, q, workspaceID)
	if err != nil || !before.Has(key) {
		return err
	}
	after := before
	after.Steps = nil
	for _, s := range before.Steps {
		if s.StatusKey != key {
			after.Steps = append(after.Steps, s)
		}
	}
	return h.checkWorkflowEdit(ctx, q, before, after, workspaceID, nil, "")
}

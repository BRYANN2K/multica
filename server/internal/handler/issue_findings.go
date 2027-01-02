package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// ── Findings ────────────────────────────────────────────────────────────────

// FindingInput is one task to make of a finding.
type FindingInput struct {
	// Key says which finding this is: the same key gives the same task.
	Key         string         `json:"key"`
	WorkflowID  string         `json:"workflow_id"`
	Title       string         `json:"title"`
	Description string         `json:"description"`
	Priority    string         `json:"priority"`
	LaneKey     string         `json:"lane_key"`
	Contract    *ContractInput `json:"contract"`
	// planned is the task as a caller inside the server already planned it, who
	// has checked where it is born. Only Key and Contract are read beside it.
	planned *plannedTask
}

type plannedTask struct {
	params  service.IssueCreateParams
	laneKey string
}

// FindingBatch is a list of findings turned into tasks in one act. It is the
// one thing an audit and an automation share.
type FindingBatch struct {
	Project db.Project
	// Source is the task the findings come from, if any.
	Source *db.Issue
	// Scope is what the keys are unique in; the source task by default.
	Scope string
	Actor linkActor
	// WhileOpen lets a finding whose task is done make a new one.
	WhileOpen bool
	Findings  []FindingInput
	// HoldRuns leaves the runs of the new tasks to the caller.
	HoldRuns bool
	// InTx writes what must exist with the new tasks or not at all.
	InTx func(ctx context.Context, tx pgx.Tx, qtx *db.Queries, issues []db.Issue) error
}

type FindingResult struct {
	Key     string
	Created bool
	Link    db.IssueHandoff
}

// CreateFindingTasks creates a task in the named studio for every finding that
// has none yet, all of them or none. The caller has checked that the actor may
// see the project.
func (h *Handler) CreateFindingTasks(ctx context.Context, batch FindingBatch) ([]FindingResult, error) {
	for attempt := 1; ; attempt++ {
		results, err := h.createFindingTasks(ctx, batch)
		if errors.Is(err, errAlreadyLinked) && attempt < handoffWriteRetries {
			continue
		}
		return results, err
	}
}

func (h *Handler) createFindingTasks(ctx context.Context, batch FindingBatch) ([]FindingResult, error) {
	project := batch.Project
	ws := project.WorkspaceID
	scope := batch.Scope
	if scope == "" && batch.Source != nil {
		scope = uuidToString(batch.Source.ID)
	}
	if scope == "" {
		return nil, refuse(http.StatusBadRequest, "invalid_findings", "findings without a source task need a scope for their keys")
	}
	if len(batch.Findings) == 0 || len(batch.Findings) > maxFindings {
		return nil, refuse(http.StatusBadRequest, "invalid_findings", "send between 1 and 50 findings")
	}
	studios, err := readProjectStudios(ctx, h.Queries, project)
	if err != nil {
		return nil, err
	}
	needsStudio := slices.ContainsFunc(batch.Findings, func(f FindingInput) bool { return f.planned == nil })
	if needsStudio && len(studios.byWorkflow) == 0 {
		return nil, refuse(http.StatusConflict, "no_pipeline", "findings become tasks of a project's studios; this project has no pipeline")
	}
	var fields []issueworkflow.ContractField
	var from *studioRef
	sourceID := pgtype.UUID{}
	fromStatus := ""
	if batch.Source != nil {
		sourceID, fromStatus = batch.Source.ID, batch.Source.Status
		from = studios.of(effectiveWorkflow(*batch.Source, project))
		def, _, err := issueworkflow.ForIssue(ctx, h.Queries, ws, batch.Source.ProjectID, batch.Source.WorkflowID)
		if err != nil {
			return nil, err
		}
		if def != nil {
			fields = def.ContractFields
		}
	}

	type pending struct {
		at       int
		key      string
		studio   pgtype.UUID
		lane     string
		contract []byte
	}
	results := make([]FindingResult, len(batch.Findings))
	var todo []pending
	var items []service.IssueBatchItem
	seen := map[string]bool{}
	opts := h.newTaskOpts(ctx, ws, batch.Actor)
	opts.SuppressRun = batch.HoldRuns
	for i, finding := range batch.Findings {
		name := strings.TrimSpace(sanitizeNullBytes(finding.Key))
		if name == "" || utf8.RuneCountInString(name) > maxFindingKeyRunes || seen[name] {
			return nil, refuse(http.StatusBadRequest, "invalid_findings", "every finding needs its own key of 1-200 characters")
		}
		seen[name] = true
		key := "finding:" + scope + ":" + name
		results[i].Key = name
		link, found, err := findLink(ctx, h.Queries, ws, key, batch.WhileOpen)
		if err != nil {
			return nil, err
		}
		if found {
			results[i].Link = link
			continue
		}
		contract, err := buildContract(finding.Contract, fields, nil)
		if err != nil {
			return nil, err
		}
		raw, err := json.Marshal(contract)
		if err != nil {
			return nil, err
		}
		planned := finding.planned
		if planned == nil {
			studio, err := util.ParseUUID(finding.WorkflowID)
			if _, ok := studios.byWorkflow[uuidToString(studio)]; err != nil || !ok {
				return nil, refuse(http.StatusBadRequest, "not_a_studio", "finding "+name+": workflow_id is not a studio of the project's pipeline")
			}
			planned = &plannedTask{laneKey: strings.TrimSpace(finding.LaneKey)}
			if planned.params, err = h.planNewTask(ctx, batch.Actor, newTask{
				project: project, studio: studio, laneKey: planned.laneKey, title: finding.Title,
				description: sanitizeNullBytes(finding.Description), priority: finding.Priority,
			}); err != nil {
				return nil, err
			}
		}
		// A task of the project's own workflow names none.
		studio, params, lane := planned.params.WorkflowID, planned.params, planned.laneKey
		if !studio.Valid {
			studio = project.WorkflowID
		}
		todo = append(todo, pending{at: i, key: key, studio: studio, lane: lane, contract: raw})
		items = append(items, service.IssueBatchItem{Params: params, Opts: opts})
	}
	if len(todo) == 0 {
		return results, nil
	}
	_, err = h.IssueService.CreateMany(ctx, items, func(ctx context.Context, tx pgx.Tx, qtx *db.Queries, issues []db.Issue) error {
		if err := stampWakeupActor(ctx, tx); err != nil {
			return err
		}
		if err := lockLinkKey(ctx, qtx, ws, "finding:"+scope); err != nil {
			return err
		}
		for i, p := range todo {
			if _, found, err := findLink(ctx, qtx, ws, p.key, batch.WhileOpen); err != nil || found {
				return cmpErr(err, errAlreadyLinked)
			}
			if err := setNewTaskLane(ctx, qtx, &issues[i], p.lane); err != nil {
				return err
			}
			link, err := qtx.CreateIssueHandoff(ctx, db.CreateIssueHandoffParams{
				WorkspaceID: ws, Kind: linkFinding, SourceIssueID: sourceID, TargetIssueID: issues[i].ID, DedupeKey: p.key,
				FromStudio: encodeStudio(from), ToStudio: encodeStudio(studios.of(p.studio)),
				FromStatusKey: fromStatus, Contract: p.contract,
				ActorType: batch.Actor.Type, ActorID: batch.Actor.ID,
			})
			if err != nil {
				return err
			}
			results[p.at].Link, results[p.at].Created = link, true
		}
		if batch.InTx != nil {
			return batch.InTx(ctx, tx, qtx, issues)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	changed := []pgtype.UUID{sourceID}
	for _, p := range todo {
		changed = append(changed, results[p.at].Link.TargetIssueID)
	}
	h.publishHandoffsChanged(ws, batch.Actor, changed...)
	return results, nil
}

// CreateIssueFindingsRequest is the body of POST /api/issues/{id}/findings.
type CreateIssueFindingsRequest struct {
	WhileOpen bool           `json:"while_open"`
	Findings  []FindingInput `json:"findings"`
}

type findingResultResponse struct {
	Key string `json:"key"`
	handoffResult
}

// CreateIssueFindings is POST /api/issues/{id}/findings: linked tasks for the
// findings of an audit.
func (h *Handler) CreateIssueFindings(w http.ResponseWriter, r *http.Request) {
	if !h.allowCheckinWrite(w, r) {
		return
	}
	r = h.withWakeupActor(r)
	source, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	actor, ok := h.requestLinkActor(w, r, source.WorkspaceID)
	if !ok {
		return
	}
	var req CreateIssueFindingsRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxHandoffRequestBytes)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	ctx := r.Context()
	if !source.ProjectID.Valid {
		writeHandoffError(w, r, refuse(http.StatusConflict, "no_pipeline", "the task is in no project"))
		return
	}
	project, err := h.Queries.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: source.ProjectID, WorkspaceID: source.WorkspaceID})
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	results, err := h.CreateFindingTasks(ctx, FindingBatch{
		Project: project, Source: &source, Actor: actor, WhileOpen: req.WhileOpen, Findings: req.Findings,
	})
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	status := http.StatusOK
	out := make([]findingResultResponse, len(results))
	for i, result := range results {
		read, err := h.handoffResult(r, source.WorkspaceID, result.Link, result.Created)
		if err != nil {
			writeHandoffError(w, r, err)
			return
		}
		out[i] = findingResultResponse{Key: result.Key, handoffResult: read}
		if result.Created {
			status = http.StatusCreated
		}
	}
	writeJSON(w, status, map[string]any{"results": out})
}

package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/middleware"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// A task goes from one studio of its project's pipeline to another as a new
// task, linked to the one it came from. One key stands for one act, checked in
// the transaction that writes it, so two clicks, a retry or two machines give
// one task.

const (
	linkPassed   = "passed"
	linkFinding  = "finding"
	linkQuestion = "question"
	linkVersion  = "version"

	maxFindings         = 50
	maxFindingKeyRunes  = 200
	maxHandoffTitle     = 1000
	maxQuestionRunes    = 8000
	handoffWriteRetries = 3
)

var (
	errAlreadyLinked = errors.New("another request already did this")
	errIssueChanged  = errors.New("the task changed while this was being done")
)

// handoffError is a refusal with the status and code a client reads.
type handoffError struct {
	status  int
	code    string
	message string
}

func (e *handoffError) Error() string { return e.message }

func refuse(status int, code, message string) error {
	return &handoffError{status: status, code: code, message: message}
}

// writeHandoffError answers any failure of the link and version endpoints.
func writeHandoffError(w http.ResponseWriter, r *http.Request, err error) {
	var refused *handoffError
	switch {
	case errors.As(err, &refused):
		writeErrorCode(w, refused.status, refused.code, refused.message)
	case errors.Is(err, errIssueChanged), errors.Is(err, errAlreadyLinked):
		writeErrorCode(w, http.StatusConflict, "issue_changed", "the task changed meanwhile; try again")
	case errors.Is(err, service.ErrProjectArchived):
		writeProjectArchived(w)
	case errors.Is(err, service.ErrProjectNotFound):
		writeError(w, http.StatusNotFound, "project not found")
	case errors.Is(err, service.ErrIssueStatusUnavailable):
		writeError(w, http.StatusConflict, "the status was archived while this request was in flight; retry")
	case writeIssueWorkflowError(w, err):
	case writeIssueBlockerError(w, err):
	case writeIfFieldTooLong(w, err):
	case writeIssueNumberCollision(w, err):
	default:
		slog.Warn("issue handoff failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "the request failed; nothing was written")
	}
}

// linkActor is who makes a link.
type linkActor struct {
	Type string
	ID   pgtype.UUID
	// Originator is the person an agent works for, whose right to start
	// another agent it borrows.
	Originator string
	// RunID is the agent's run making the request.
	RunID pgtype.UUID
}

func (h *Handler) requestLinkActor(w http.ResponseWriter, r *http.Request, workspaceID pgtype.UUID) (linkActor, bool) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return linkActor{}, false
	}
	actorType, actorID := h.resolveActor(r, userID, uuidToString(workspaceID))
	id, ok := parseUUIDOrBadRequest(w, actorID, "actor id")
	if !ok {
		return linkActor{}, false
	}
	actor := linkActor{Type: actorType, ID: id, Originator: h.invokeOriginatorFromRequest(r, actorType, actorID)}
	if actorType == "agent" {
		if task, ok := h.taskFromRequestHeader(r); ok && uuidToString(task.AgentID) == actorID {
			actor.RunID = task.ID
		}
	}
	return actor, true
}

// checkAssignable is the gate of handing a task to someone, for a caller that
// is not an HTTP assignment: the same rules validateAssigneePair and
// requireAssigneeCanAccessProject apply.
func (h *Handler) checkAssignable(ctx context.Context, actor linkActor, workspaceID, projectID pgtype.UUID, assigneeType pgtype.Text, assigneeID pgtype.UUID) error {
	if !assigneeType.Valid || !assigneeID.Valid {
		return nil
	}
	agentID := assigneeID
	switch assigneeType.String {
	case "member":
		if _, err := h.Queries.GetMemberByUserAndWorkspace(ctx, db.GetMemberByUserAndWorkspaceParams{UserID: assigneeID, WorkspaceID: workspaceID}); err != nil {
			return refuse(http.StatusBadRequest, "invalid_assignee", "the step hands to someone who is not a member of this workspace")
		}
		return nil
	case "squad":
		squad, err := h.Queries.GetSquadInWorkspace(ctx, db.GetSquadInWorkspaceParams{ID: assigneeID, WorkspaceID: workspaceID})
		if err != nil {
			return refuse(http.StatusBadRequest, "invalid_assignee", "the step hands to a squad that does not exist")
		}
		agentID = squad.LeaderID
	}
	agent, err := h.Queries.GetAgentInWorkspace(ctx, db.GetAgentInWorkspaceParams{ID: agentID, WorkspaceID: workspaceID})
	if err != nil || agent.ArchivedAt.Valid {
		return refuse(http.StatusBadRequest, "invalid_assignee", "the step hands to an agent that is gone")
	}
	if !h.canInvokeAgent(ctx, agent, actor.Type, uuidToString(actor.ID), actor.Originator, uuidToString(workspaceID)) {
		return refuse(http.StatusForbidden, "assignee_not_allowed", "you do not have permission to assign work to this agent")
	}
	if !projectID.Valid || !agent.OwnerID.Valid {
		return nil
	}
	project, err := h.Queries.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: projectID, WorkspaceID: workspaceID})
	if err != nil {
		return err
	}
	if project.Visibility != projectaccess.VisibilityPrivate {
		return nil
	}
	hidden, err := projectaccess.ForPrincipals(ctx, h.Queries, workspaceID, agent.OwnerID)
	if err != nil {
		return err
	}
	if !hidden.CanSeeProject(projectID) {
		return refuse(http.StatusForbidden, string(ReasonProjectAccessBlocked), "the agent of the step cannot access this project")
	}
	return nil
}

// studioRef is a studio as a link records it: a step of the pipeline and the
// workflow it names.
type studioRef struct {
	WorkflowID   string `json:"workflow_id"`
	StepKey      string `json:"step_key,omitempty"`
	Name         string `json:"name,omitempty"`
	WorkflowName string `json:"workflow_name,omitempty"`
}

// projectStudios are the studios of a project's pipeline by workflow id, and
// the names of every workflow. A project without a pipeline has none.
type projectStudios struct {
	byWorkflow map[string]studioRef
	names      map[string]string
}

func readProjectStudios(ctx context.Context, q *db.Queries, project db.Project) (projectStudios, error) {
	out := projectStudios{byWorkflow: map[string]studioRef{}, names: map[string]string{}}
	rows, err := q.ListIssueWorkflows(ctx, project.WorkspaceID)
	if err != nil {
		return out, err
	}
	byID := make(map[string]db.IssueWorkflow, len(rows))
	for _, row := range rows {
		byID[uuidToString(row.ID)] = row
		out.names[uuidToString(row.ID)] = row.Name
	}
	pipeline, ok := byID[uuidToString(project.PipelineWorkflowID)]
	if !ok || !project.PipelineWorkflowID.Valid {
		return out, nil
	}
	def, err := issueworkflow.Decode(pipeline)
	if err != nil {
		return out, err
	}
	resolver := issuestatus.NewResolver(project.WorkspaceID)
	for _, step := range def.Steps {
		if _, exists := byID[step.ChildWorkflowID]; !exists {
			continue
		}
		// Two steps may name one studio; the first one stands for it.
		if _, listed := out.byWorkflow[step.ChildWorkflowID]; listed {
			continue
		}
		out.byWorkflow[step.ChildWorkflowID] = studioRef{
			WorkflowID: step.ChildWorkflowID, StepKey: step.StatusKey,
			Name:         def.StepName(step.StatusKey, resolver.Name(ctx, q, step.StatusKey)),
			WorkflowName: out.names[step.ChildWorkflowID],
		}
	}
	return out, nil
}

// of describes a workflow as a studio, nil when there is none to name.
func (s projectStudios) of(workflowID pgtype.UUID) *studioRef {
	id := uuidToString(workflowID)
	if !workflowID.Valid {
		return nil
	}
	if ref, ok := s.byWorkflow[id]; ok {
		return &ref
	}
	return &studioRef{WorkflowID: id, WorkflowName: s.names[id]}
}

func effectiveWorkflow(issue db.Issue, project db.Project) pgtype.UUID {
	if issue.WorkflowID.Valid {
		return issue.WorkflowID
	}
	return project.WorkflowID
}

func encodeStudio(s *studioRef) []byte {
	if s == nil {
		return nil
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return nil
	}
	return raw
}

func decodeStudio(raw []byte) *studioRef {
	var s studioRef
	if len(raw) == 0 || json.Unmarshal(raw, &s) != nil {
		return nil
	}
	return &s
}

// firstStep is where a task enters a workflow: the first status on its board
// that is not a parking lot.
func firstStep(def issueworkflow.Definition) string {
	for _, s := range def.Steps {
		if s.StatusKey != issuestatus.Backlog {
			return s.StatusKey
		}
	}
	return issueworkflow.StartStatus
}

// newTask is a task to create in a studio.
type newTask struct {
	project     db.Project
	studio      pgtype.UUID
	laneKey     string
	title       string
	description string
	priority    string
}

// planNewTask checks everything creating the task needs and returns its
// create parameters: it starts on the first step of the studio, with that
// step's handler, as any new task does.
func (h *Handler) planNewTask(ctx context.Context, actor linkActor, task newTask) (service.IssueCreateParams, error) {
	var none service.IssueCreateParams
	ws := task.project.WorkspaceID
	title := strings.TrimSpace(sanitizeNullBytes(task.title))
	if title == "" || utf8.RuneCountInString(title) > maxHandoffTitle {
		return none, refuse(http.StatusBadRequest, "invalid_title", "title must be 1-1000 characters")
	}
	priority := task.priority
	if priority == "" {
		priority = "none"
	}
	if !slices.Contains(validIssuePriorities, priority) {
		return none, refuse(http.StatusBadRequest, "invalid_priority", "unknown priority")
	}
	def, _, err := issueworkflow.ForIssue(ctx, h.Queries, ws, task.project.ID, task.studio)
	if err != nil {
		return none, err
	}
	if def == nil {
		return none, refuse(http.StatusConflict, "studio_gone", "the studio no longer exists")
	}
	if task.laneKey != "" && !hasLane(def, task.laneKey) {
		return none, refuse(http.StatusBadRequest, "unknown_lane", "the studio has no lane "+task.laneKey)
	}
	params := service.IssueCreateParams{
		WorkspaceID: ws, ProjectID: task.project.ID, Title: title,
		Description: pgtype.Text{String: task.description, Valid: task.description != ""},
		Status:      firstStep(*def), Priority: priority,
		CreatorType: actor.Type, CreatorID: actor.ID,
		// The task it comes from is often still open under the same title.
		AllowDuplicate: true,
	}
	if task.studio != task.project.WorkflowID {
		params.WorkflowID = task.studio
	}
	// An agent's task carries its run, as `issue create` does, so what runs on
	// it later keeps the person the run worked for.
	if actor.Type == "agent" && actor.RunID.Valid {
		params.OriginType = pgtype.Text{String: "agent_create", Valid: true}
		params.OriginID = actor.RunID
	}
	if step, ok := def.Step(params.Status); ok && step.HandsOff() {
		t, id, ok := issueworkflow.ResolveHandler(step, task.project, actor.Type, actor.ID)
		if ok && !h.handoffTargetRetired(ctx, ws, t, id) {
			params.AssigneeType, params.AssigneeID = pgtype.Text{String: t, Valid: true}, id
			if err := h.checkAssignable(ctx, actor, ws, task.project.ID, params.AssigneeType, params.AssigneeID); err != nil {
				return none, err
			}
		}
	}
	return params, nil
}

func (h *Handler) newTaskOpts(ctx context.Context, workspaceID pgtype.UUID, actor linkActor) service.IssueCreateOpts {
	prefix := h.getIssuePrefix(ctx, workspaceID)
	platform, _, _ := middleware.ClientMetadataFromContext(ctx)
	return service.IssueCreateOpts{
		ActorID:  uuidToString(actor.ID),
		Platform: platform,
		BroadcastPayload: func(issue db.Issue, _ []db.Attachment, labels []db.IssueLabel) map[string]any {
			payload := issueToResponse(issue, prefix)
			h.fillStatusCategory(ctx, issue.WorkspaceID, projectaccess.Hidden{}, &payload)
			responses := labelsToResponse(labels)
			payload.Labels = &responses
			return map[string]any{"issue": publicBlockerResponse(payload)}
		},
	}
}

// findLink is the act a key already did, while its task stands for it.
func findLink(ctx context.Context, q *db.Queries, workspaceID pgtype.UUID, key string, whileOpen bool) (db.IssueHandoff, bool, error) {
	link, err := q.FindLiveIssueHandoff(ctx, db.FindLiveIssueHandoffParams{WorkspaceID: workspaceID, DedupeKey: key, WhileOpen: whileOpen})
	if errors.Is(err, pgx.ErrNoRows) {
		return db.IssueHandoff{}, false, nil
	}
	return link, err == nil, err
}

func lockLinkKey(ctx context.Context, q *db.Queries, workspaceID pgtype.UUID, key string) error {
	return q.LockIssueHandoffKey(ctx, "handoff:"+uuidToString(workspaceID)+":"+key)
}

// receivedCriteria are the criteria the task was handed when it was made, whose
// numbers it keeps.
func (h *Handler) receivedCriteria(ctx context.Context, issue db.Issue) ([]ContractCriterion, error) {
	links, err := h.Queries.ListIssueHandoffsOfIssue(ctx, db.ListIssueHandoffsOfIssueParams{WorkspaceID: issue.WorkspaceID, IssueID: issue.ID})
	if err != nil {
		return nil, err
	}
	var out []ContractCriterion
	for _, link := range links {
		if link.TargetIssueID != issue.ID || (link.Kind != linkPassed && link.Kind != linkFinding) {
			continue
		}
		if contract := decodeContract(link.Contract); contract != nil {
			out = contract.Criteria
		}
	}
	return out, nil
}

// ── Passing a task on ───────────────────────────────────────────────────────

// PassIssueRequest is the body of POST /api/issues/{id}/handoffs.
type PassIssueRequest struct {
	// WorkflowID is the studio to pass to.
	WorkflowID string `json:"workflow_id"`
	// Title, description and priority default to the task's own.
	Title       string         `json:"title"`
	Description *string        `json:"description"`
	Priority    string         `json:"priority"`
	LaneKey     string         `json:"lane_key"`
	Contract    *ContractInput `json:"contract"`
}

type handoffResult struct {
	Created bool                `json:"created"`
	Issue   IssueResponse       `json:"issue"`
	Link    handoffLinkResponse `json:"link"`
}

// PassIssue is POST /api/issues/{id}/handoffs: it passes a task to another
// studio of its project's pipeline.
func (h *Handler) PassIssue(w http.ResponseWriter, r *http.Request) {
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
	var req PassIssueRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxHandoffRequestBytes)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	studio, ok := parseUUIDOrBadRequest(w, req.WorkflowID, "workflow_id")
	if !ok {
		return
	}
	ctx := r.Context()
	for attempt := 1; ; attempt++ {
		link, created, err := h.passIssue(r, source, studio, req, actor)
		if (errors.Is(err, errIssueChanged) || errors.Is(err, errAlreadyLinked)) && attempt < handoffWriteRetries {
			if source, err = h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: source.ID, WorkspaceID: source.WorkspaceID}); err == nil {
				continue
			}
			err = refuse(http.StatusNotFound, "issue_not_found", "issue not found")
		}
		if err != nil {
			writeHandoffError(w, r, err)
			return
		}
		h.writeHandoffResult(w, r, source.WorkspaceID, link, created)
		return
	}
}

func (h *Handler) passIssue(r *http.Request, source db.Issue, studio pgtype.UUID, req PassIssueRequest, actor linkActor) (db.IssueHandoff, bool, error) {
	ctx := r.Context()
	var none db.IssueHandoff
	ws := source.WorkspaceID
	noPipeline := refuse(http.StatusConflict, "no_pipeline", "only a task of a project with a pipeline can be passed to a studio")
	if !source.ProjectID.Valid {
		return none, false, noPipeline
	}
	if source.TriageState.Valid {
		return none, false, refuse(http.StatusConflict, "issue_in_triage", "accept the task from triage before passing it on")
	}
	project, err := h.Queries.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: source.ProjectID, WorkspaceID: ws})
	if err != nil {
		return none, false, err
	}
	studios, err := readProjectStudios(ctx, h.Queries, project)
	if err != nil {
		return none, false, err
	}
	if len(studios.byWorkflow) == 0 {
		return none, false, noPipeline
	}
	if _, ok := studios.byWorkflow[uuidToString(studio)]; !ok {
		return none, false, refuse(http.StatusBadRequest, "not_a_studio", "workflow_id is not a studio of the project's pipeline")
	}
	from := effectiveWorkflow(source, project)
	if from == studio {
		return none, false, refuse(http.StatusConflict, "same_studio", "the task is already in this studio")
	}
	key := "pass:" + uuidToString(source.ID) + ":" + uuidToString(studio)
	if link, found, err := findLink(ctx, h.Queries, ws, key, false); err != nil || found {
		return link, false, err
	}

	def, _, err := issueworkflow.ForIssue(ctx, h.Queries, ws, source.ProjectID, source.WorkflowID)
	if err != nil {
		return none, false, err
	}
	var fields []issueworkflow.ContractField
	handed := ""
	if def != nil {
		fields, handed = def.ContractFields, def.HandedStatusKey
	}
	received, err := h.receivedCriteria(ctx, source)
	if err != nil {
		return none, false, err
	}
	contract, err := buildContract(req.Contract, fields, received)
	if err != nil {
		return none, false, err
	}
	contract.Contested = contestedIn(source.Description.String)
	rawContract, err := json.Marshal(contract)
	if err != nil {
		return none, false, err
	}

	// Moving the old task takes the rights and rules of moving it by hand. A
	// task already finished stays where it is.
	var move *db.UpdateIssueParams
	var handoff *workflowHandoff
	var run *db.AgentTaskQueue
	if handed != "" && source.Status != handed && !issuestatus.IsTerminal(ctx, h.Queries, ws, source.Status) {
		params := moveParams(source, handed)
		run = h.agentRunOnIssue(r, actor.Type, source)
		if handoff, err = h.applyIssueWorkflow(ctx, source, &params, true, false, false, run); err != nil {
			return none, false, err
		}
		if handoff != nil {
			if err := h.checkAssignable(ctx, actor, ws, source.ProjectID, params.AssigneeType, params.AssigneeID); err != nil {
				return none, false, err
			}
		}
		params.SourceTaskID = h.wakeupSourceTaskID(r)
		move = &params
		ctx = withWakeupHandedTo(ctx, h.handedToAgent(ctx, source, params, handoff != nil))
	} else if err := h.checkPassingOn(ctx, h.Queries, source); err != nil {
		return none, false, err
	}

	task := newTask{project: project, studio: studio, laneKey: strings.TrimSpace(req.LaneKey),
		title: req.Title, description: source.Description.String, priority: req.Priority}
	if strings.TrimSpace(task.title) == "" {
		task.title = source.Title
	}
	if req.Description != nil {
		task.description = sanitizeNullBytes(*req.Description)
	}
	if task.priority == "" {
		task.priority = source.Priority
	}
	params, err := h.planNewTask(ctx, actor, task)
	if err != nil {
		return none, false, err
	}
	labels, err := h.Queries.ListLabelsByIssue(ctx, db.ListLabelsByIssueParams{IssueID: source.ID, WorkspaceID: ws})
	if err != nil {
		return none, false, err
	}
	for _, label := range labels {
		params.LabelIDs = append(params.LabelIDs, label.ID)
	}

	var link db.IssueHandoff
	var moved db.Issue
	var cancelled []db.AgentTaskQueue
	opts := h.newTaskOpts(ctx, ws, actor)
	opts.InTx = func(ctx context.Context, tx pgx.Tx, qtx *db.Queries, issue *db.Issue) error {
		if err := stampWakeupActor(ctx, tx); err != nil {
			return err
		}
		if err := lockLinkKey(ctx, qtx, ws, key); err != nil {
			return err
		}
		if _, found, err := findLink(ctx, qtx, ws, key, false); err != nil || found {
			return cmpErr(err, errAlreadyLinked)
		}
		locked, err := qtx.LockIssueForDescriptionUpdate(ctx, db.LockIssueForDescriptionUpdateParams{ID: source.ID, WorkspaceID: ws})
		if errors.Is(err, pgx.ErrNoRows) {
			return refuse(http.StatusNotFound, "issue_not_found", "the task was deleted")
		}
		if err != nil {
			return err
		}
		if move != nil {
			if locked.Revision != source.Revision {
				return errIssueChanged
			}
			if moved, cancelled, err = updateIssueStoppingWakeups(ctx, qtx, *move); err != nil {
				return err
			}
		} else if err := h.checkPassingOn(ctx, qtx, locked); err != nil {
			return err
		}
		if err := setNewTaskLane(ctx, qtx, issue, task.laneKey); err != nil {
			return err
		}
		link, err = qtx.CreateIssueHandoff(ctx, db.CreateIssueHandoffParams{
			WorkspaceID: ws, Kind: linkPassed, SourceIssueID: source.ID, TargetIssueID: issue.ID, DedupeKey: key,
			FromStudio: encodeStudio(studios.of(from)), ToStudio: encodeStudio(studios.of(studio)),
			FromStatusKey: locked.Status, Contract: rawContract,
			ActorType: actor.Type, ActorID: actor.ID,
		})
		return err
	}
	if _, err := h.IssueService.Create(ctx, params, opts); err != nil {
		return none, false, err
	}
	if move != nil {
		h.followRequestMove(r.WithContext(ctx), source, moved, handoff, run, cancelled, actor, "issue_handoff")
	}
	h.publishHandoffsChanged(ws, actor, source.ID, link.TargetIssueID)
	return link, true, nil
}

// cmpErr is err when there is one, else other.
func cmpErr(err, other error) error {
	if err != nil {
		return err
	}
	return other
}

// moveParams is a status change of the issue that keeps everything else.
func moveParams(issue db.Issue, status string) db.UpdateIssueParams {
	return db.UpdateIssueParams{
		ID:               issue.ID,
		ExpectedRevision: pgtype.Int8{Int64: issue.Revision, Valid: true},
		Status:           pgtype.Text{String: status, Valid: true},
		AssigneeType:     issue.AssigneeType,
		AssigneeID:       issue.AssigneeID,
		StartDate:        issue.StartDate,
		DueDate:          issue.DueDate,
		ParentIssueID:    issue.ParentIssueID,
		ProjectID:        issue.ProjectID,
		Stage:            issue.Stage,
	}
}

func setNewTaskLane(ctx context.Context, qtx *db.Queries, issue *db.Issue, lane string) error {
	if lane == "" {
		return nil
	}
	updated, err := qtx.SetIssueLane(ctx, db.SetIssueLaneParams{
		ID: issue.ID, WorkspaceID: issue.WorkspaceID, LaneKey: pgtype.Text{String: lane, Valid: true},
	})
	if err != nil {
		return err
	}
	*issue = updated
	return nil
}

// followRequestMove does what a person's status change does once it is
// written: tells the clients, starts the run of the step, holds a task that
// came back too often and tells the parent.
func (h *Handler) followRequestMove(r *http.Request, prev, issue db.Issue, handoff *workflowHandoff, run *db.AgentTaskQueue, cancelled []db.AgentTaskQueue, actor linkActor, source string) {
	ctx := r.Context()
	ws := issue.WorkspaceID
	workspaceID, actorID := uuidToString(ws), uuidToString(actor.ID)
	h.broadcastCancelledWakeups(ctx, ws, cancelled)
	h.advanceRunStep(ctx, run, prev, issue)
	statusChanged := prev.Status != issue.Status
	assigneeChanged := prev.AssigneeType != issue.AssigneeType || prev.AssigneeID != issue.AssigneeID
	if assigneeChanged || statusChanged {
		h.reconcileUnclaimedRuns(ctx, prev, issue, handoff != nil, actor.Type, actorID)
	}
	runActor := h.issueRunActor(r, actor.Type, actorID)
	trigger, willRun := h.IssueService.WillEnqueueRun(ctx, service.IssueTriggerInput{
		Issue: issue, PrevStatus: prev.Status, AssigneeChanged: assigneeChanged || handoff != nil,
		StatusChanged: statusChanged, EnteredHandoffStep: handoff != nil,
	}, h.issueTriggerWriteProbe(r, actor.Type, actorID, runActor, workspaceID, issue))
	resp := issueToResponse(issue, h.getIssuePrefix(ctx, ws))
	h.fillStatusCategory(ctx, ws, projectaccess.Hidden{}, &resp)
	payload := map[string]any{
		"issue":              resp,
		"status_changed":     statusChanged,
		"assignee_changed":   assigneeChanged,
		"prev_status":        prev.Status,
		"prev_assignee_type": textToPtr(prev.AssigneeType),
		"prev_assignee_id":   uuidToPtr(prev.AssigneeID),
		"creator_type":       prev.CreatorType,
		"creator_id":         uuidToString(prev.CreatorID),
		"source":             source,
	}
	if handoff != nil {
		payload["workflow_handoff"] = workflowHandoffPayload(issue, handoff, h.workflowHandoffBrief(ctx, issue, handoff), willRun)
	}
	h.publish(protocol.EventIssueUpdated, workspaceID, actor.Type, actorID, payload)
	h.resolveIssueRun(r, issue, trigger, willRun, false, actor.Type, actorID, runActor, workspaceID, "")
	if handoff != nil {
		h.followHandoffStep(ctx, prev, issue)
		if handoff.hold != nil {
			h.recordWorkflowHold(ctx, issue, *handoff.hold)
		}
	}
	if statusChanged && issue.ParentIssueID.Valid {
		h.processChildEvents(ctx, issue.ParentIssueID)
	}
}

func (h *Handler) publishHandoffsChanged(workspaceID pgtype.UUID, actor linkActor, issueIDs ...pgtype.UUID) {
	for _, id := range issueIDs {
		if id.Valid {
			h.publish(protocol.EventIssueHandoffsChanged, uuidToString(workspaceID), actor.Type, uuidToString(actor.ID),
				map[string]any{"issue_id": uuidToString(id)})
		}
	}
}

func (h *Handler) writeHandoffResult(w http.ResponseWriter, r *http.Request, workspaceID pgtype.UUID, link db.IssueHandoff, created bool) {
	result, err := h.handoffResult(r, workspaceID, link, created)
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	writeJSON(w, status, result)
}

// handoffResult is an act as its caller reads it.
func (h *Handler) handoffResult(r *http.Request, workspaceID pgtype.UUID, link db.IssueHandoff, created bool) (handoffResult, error) {
	ctx := r.Context()
	out := handoffResult{Created: created}
	hidden, err := h.hiddenProjects(r, uuidToString(workspaceID))
	if err != nil {
		return out, err
	}
	links, err := h.renderHandoffLinks(ctx, workspaceID, []db.IssueHandoff{link}, hidden)
	if err != nil {
		return out, err
	}
	issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: link.TargetIssueID, WorkspaceID: workspaceID})
	if err != nil {
		return out, err
	}
	if len(links) == 0 || !hidden.CanSeeProject(issue.ProjectID) {
		return out, refuse(http.StatusNotFound, "issue_not_found", "issue not found")
	}
	out.Link = links[0]
	out.Issue = issueToResponse(issue, h.getIssuePrefix(ctx, workspaceID))
	h.fillStatusCategory(ctx, workspaceID, hidden, &out.Issue)
	return out, nil
}

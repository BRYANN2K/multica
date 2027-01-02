package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// ── Going back ──────────────────────────────────────────────────────────────

// AskBackRequest is the body of POST /api/issues/{id}/ask-back.
type AskBackRequest struct {
	Question string `json:"question"`
	// IssueID goes further back than the task this one came from.
	IssueID string `json:"issue_id"`
}

type askBackResult struct {
	handoffResult
	// Reopened: the task asked was finished and is open again.
	Reopened bool `json:"reopened"`
	// Waiting: the asking task now waits for the one asked.
	Waiting bool `json:"waiting"`
}

// AskBack is POST /api/issues/{id}/ask-back: a question from a later studio to
// the task it came from, which the later one then waits for. That task is
// opened again; when it cannot be, a new linked one takes the question in its
// studio.
func (h *Handler) AskBack(w http.ResponseWriter, r *http.Request) {
	if !h.allowCheckinWrite(w, r) {
		return
	}
	r = h.withBlockerViewer(h.withWakeupActor(r))
	later, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	actor, ok := h.requestLinkActor(w, r, later.WorkspaceID)
	if !ok {
		return
	}
	var req AskBackRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxHandoffRequestBytes)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Question = cleanText(req.Question)
	if req.Question == "" || utf8.RuneCountInString(req.Question) > maxQuestionRunes {
		writeErrorCode(w, http.StatusBadRequest, "invalid_question", "question must be 1-8000 characters")
		return
	}
	ask := askBack{actor: actor, later: later, question: req.Question}
	if req.IssueID != "" {
		asked, ok := h.loadIssueForUser(w, r, req.IssueID)
		if !ok {
			return
		}
		ask.askedID = asked.ID
	}
	ctx := r.Context()
	for attempt := 1; ; attempt++ {
		result, err := h.askBack(r, ask)
		if (errors.Is(err, errIssueChanged) || errors.Is(err, errAlreadyLinked)) && attempt < handoffWriteRetries {
			if ask.later, err = h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: later.ID, WorkspaceID: later.WorkspaceID}); err == nil {
				continue
			}
		}
		if err != nil {
			writeHandoffError(w, r, err)
			return
		}
		read, err := h.handoffResult(r, later.WorkspaceID, result.link, result.created)
		if err != nil {
			writeHandoffError(w, r, err)
			return
		}
		status := http.StatusOK
		if result.created || result.reopened {
			status = http.StatusCreated
		}
		writeJSON(w, status, askBackResult{handoffResult: read, Reopened: result.reopened, Waiting: result.waiting})
		return
	}
}

type askBack struct {
	actor    linkActor
	later    db.Issue
	askedID  pgtype.UUID
	question string
}

type askedBack struct {
	link     db.IssueHandoff
	created  bool
	reopened bool
	waiting  bool
}

// origin finds the link by which the asking task, or an earlier one of its
// path, left the task to ask.
func (h *Handler) origin(ctx context.Context, ask askBack) (db.IssueHandoff, error) {
	var none db.IssueHandoff
	ws := ask.later.WorkspaceID
	nothing := refuse(http.StatusConflict, "nothing_to_go_back_to", "this task did not come from another one")
	path, err := h.Queries.ListIssueHandoffPaths(ctx, db.ListIssueHandoffPathsParams{WorkspaceID: ws, IssueIds: []pgtype.UUID{ask.later.ID}})
	if err != nil {
		return none, err
	}
	onPath := map[pgtype.UUID]bool{ask.later.ID: true}
	for _, node := range path {
		if node.Depth < 0 {
			onPath[node.IssueID] = true
		}
	}
	// The link whose source is the task to ask, and whose target leads here.
	of, asked := ask.later.ID, ask.askedID
	if asked.Valid {
		if !onPath[asked] || asked == ask.later.ID {
			return none, refuse(http.StatusBadRequest, "not_an_earlier_task", "issue_id is not a task this one came from")
		}
		of = asked
	}
	links, err := h.Queries.ListIssueHandoffsOfIssue(ctx, db.ListIssueHandoffsOfIssueParams{WorkspaceID: ws, IssueID: of})
	if err != nil {
		return none, err
	}
	for i := len(links) - 1; i >= 0; i-- {
		link := links[i]
		if link.Kind != linkPassed && link.Kind != linkFinding {
			continue
		}
		if asked.Valid && link.SourceIssueID == asked && onPath[link.TargetIssueID] {
			return link, nil
		}
		if !asked.Valid && link.TargetIssueID == ask.later.ID {
			return link, nil
		}
	}
	return none, nothing
}

func askKey(later, asked pgtype.UUID, studio, question string) string {
	who := studio
	if asked.Valid {
		who = uuidToString(asked)
	}
	sum := sha256.Sum256([]byte(criterionKey(verdictCriterion, question)))
	return "ask:" + uuidToString(later) + ":" + who + ":" + hex.EncodeToString(sum[:16])
}

func (h *Handler) askBack(r *http.Request, ask askBack) (askedBack, error) {
	ctx := r.Context()
	var out askedBack
	ws := ask.later.WorkspaceID
	origin, err := h.origin(ctx, ask)
	if err != nil {
		return out, err
	}
	studio := decodeStudio(origin.FromStudio)
	var studioID string
	if studio != nil {
		studioID = studio.WorkflowID
	}
	key := askKey(ask.later.ID, origin.SourceIssueID, studioID, ask.question)

	var asked db.Issue
	var askedProject db.Project
	exists := false
	if origin.SourceIssueID.Valid {
		asked, err = h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: origin.SourceIssueID, WorkspaceID: ws})
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return out, err
		}
		exists = err == nil
	}
	var def *issueworkflow.Definition
	handed := ""
	if exists {
		if hidden, err := h.issueInHiddenProject(r, uuidToString(ws), asked.ID); err != nil || hidden {
			return out, cmpErr(err, refuse(http.StatusNotFound, "issue_not_found", "issue not found"))
		}
		if def, askedProject, err = issueworkflow.ForIssue(ctx, h.Queries, ws, asked.ProjectID, asked.WorkflowID); err != nil {
			return out, err
		}
		if def != nil {
			handed = def.HandedStatusKey
		}
	}

	// The same question asked again while it is still open is the same act.
	if link, found, err := findLink(ctx, h.Queries, ws, key, true); err != nil {
		return out, err
	} else if found && !h.answered(ctx, ws, link.TargetIssueID) {
		out.link, out.waiting = link, h.waitsFor(ctx, ws, ask.later.ID, link.TargetIssueID)
		return out, nil
	}

	category := ""
	if exists {
		category = issuestatus.Category(ctx, h.Queries, ws, asked.Status)
	}
	finished := exists && (category == issuestatus.CategoryDone || (handed != "" && asked.Status == handed))
	anew := !exists || def == nil || category == issuestatus.CategoryClosed ||
		askedProject.ArchivedAt.Valid || (finished && askedProject.ReopenForbidden)
	if anew {
		return h.askNew(r, ask, origin, studio, asked, exists, key)
	}
	return h.askAgain(r, ask, origin, asked, askedProject, *def, finished, key)
}

// answered reports whether the task asked reached the status its workflow
// gives a task that moves on.
func (h *Handler) answered(ctx context.Context, workspaceID, issueID pgtype.UUID) bool {
	issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issueID, WorkspaceID: workspaceID})
	if err != nil {
		return false
	}
	def, _, err := issueworkflow.ForIssue(ctx, h.Queries, workspaceID, issue.ProjectID, issue.WorkflowID)
	return err == nil && def != nil && def.HandedStatusKey != "" && issue.Status == def.HandedStatusKey
}

func (h *Handler) waitsFor(ctx context.Context, workspaceID, waiting, blocker pgtype.UUID) bool {
	rows, err := h.Queries.ListIssueBlockersForIssue(ctx, db.ListIssueBlockersForIssueParams{WorkspaceID: workspaceID, IssueID: waiting})
	if err != nil {
		return false
	}
	return slices.ContainsFunc(rows, func(b db.ListIssueBlockersForIssueRow) bool { return b.ID == blocker && !b.Closed.Bool })
}

// heldUntil keeps the tasks waiting on issue waiting until it finishes or
// reaches the status its workflow gives a task that moves on.
func heldUntil(ctx context.Context, qtx *db.Queries, issue db.Issue, handed string) error {
	steps := []string{}
	if handed != "" {
		steps = []string{handed}
	}
	return qtx.SetIssueMergedSteps(ctx, db.SetIssueMergedStepsParams{IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, Steps: steps})
}

// askAgain asks the task itself, opening it again when it was finished.
func (h *Handler) askAgain(r *http.Request, ask askBack, origin db.IssueHandoff, asked db.Issue, project db.Project, def issueworkflow.Definition, finished bool, key string) (askedBack, error) {
	ctx := r.Context()
	var out askedBack
	ws := asked.WorkspaceID
	actor := ask.actor
	var move *db.UpdateIssueParams
	var handoff *workflowHandoff
	var run *db.AgentTaskQueue
	if finished {
		// Back to where it was when it left, else to where its workflow starts.
		step := origin.FromStatusKey
		if !def.Has(step) || step == def.HandedStatusKey || issuestatus.IsTerminal(ctx, h.Queries, ws, step) {
			step = firstStep(def)
		}
		params := moveParams(asked, step)
		run = h.agentRunOnIssue(r, actor.Type, asked)
		var err error
		handoff, err = h.applyIssueWorkflow(ctx, asked, &params, true, false, false, run)
		var waits *issueworkflow.WaitsForPersonError
		if errors.As(err, &waits) {
			// A question is always possible. The task opens on the person's
			// step it still has to go through.
			params = moveParams(asked, waits.Step)
			handoff, err = h.applyIssueWorkflow(ctx, asked, &params, true, false, false, run)
		}
		if err != nil {
			return out, err
		}
		if handoff != nil {
			if err := h.checkAssignable(ctx, actor, ws, asked.ProjectID, params.AssigneeType, params.AssigneeID); err != nil {
				return out, err
			}
		}
		params.SourceTaskID = h.wakeupSourceTaskID(r)
		move = &params
		ctx = withWakeupHandedTo(ctx, h.handedToAgent(ctx, asked, params, handoff != nil))
	}
	blocks := asked.ID != ask.later.ID && !issuestatus.IsTerminal(ctx, h.Queries, ws, ask.later.Status)

	// The question names whoever has the task, so that it reaches them.
	assigneeType, assigneeID := asked.AssigneeType, asked.AssigneeID
	if move != nil {
		assigneeType, assigneeID = move.AssigneeType, move.AssigneeID
	}
	content := ask.question
	if assigneeType.Valid && assigneeID.Valid {
		name := strings.NewReplacer("[", "", "]", "").Replace(h.actorDisplayName(ctx, ws, assigneeType.String, assigneeID))
		content = "[@" + name + "](mention://" + assigneeType.String + "/" + uuidToString(assigneeID) + ") " + content
	}
	scanned, commentSaved := h.scanCommentWrite(ctx, ws, CommentWrite{
		Content: content, MaxRunes: maxQuestionRunes, AgentWritten: actor.Type == "agent",
	}, false)

	tx, err := h.beginWakeupWrite(ctx)
	if err != nil {
		return out, err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if err := qtx.LockIssueBlockerGraph(ctx, ws); err != nil {
		return out, err
	}
	if err := lockLinkKey(ctx, qtx, ws, key); err != nil {
		return out, err
	}
	if link, found, err := findLink(ctx, qtx, ws, key, true); err != nil {
		return out, err
	} else if found && !h.answered(ctx, ws, link.TargetIssueID) {
		return out, errAlreadyLinked
	}
	locked, err := qtx.LockIssueForDescriptionUpdate(ctx, db.LockIssueForDescriptionUpdateParams{ID: asked.ID, WorkspaceID: ws})
	if err != nil {
		return out, cmpErr(mapNoRows(err), errIssueChanged)
	}
	var moved db.Issue
	var cancelled []db.AgentTaskQueue
	if move != nil {
		if locked.Revision != asked.Revision {
			return out, errIssueChanged
		}
		if moved, cancelled, err = updateIssueStoppingWakeups(ctx, qtx, *move); err != nil {
			return out, err
		}
	}
	if err := heldUntil(ctx, qtx, asked, def.HandedStatusKey); err != nil {
		return out, err
	}
	if blocks {
		if err := service.AddIssueBlocker(ctx, qtx, ws, ask.later.ID, asked.ID, actor.Type, actor.ID); err != nil {
			return out, err
		}
	}
	params := db.CreateCommentParams{
		ID: dbid.NewV7(), IssueID: asked.ID, WorkspaceID: ws, AuthorType: actor.Type, AuthorID: actor.ID,
		Content: scanned.Content, Type: "comment", SourceTaskID: h.wakeupSourceTaskID(r),
	}
	created, err := qtx.CreateComment(ctx, params)
	if err != nil {
		return out, err
	}
	studios, err := readProjectStudios(ctx, qtx, project)
	if err != nil {
		return out, err
	}
	link, err := qtx.CreateIssueHandoff(ctx, db.CreateIssueHandoffParams{
		WorkspaceID: ws, Kind: linkQuestion, SourceIssueID: ask.later.ID, TargetIssueID: asked.ID, DedupeKey: key,
		FromStudio:    encodeStudio(studios.of(effectiveWorkflow(ask.later, project))),
		ToStudio:      encodeStudio(studios.of(effectiveWorkflow(asked, project))),
		FromStatusKey: ask.later.Status, Question: ask.question,
		ActorType: actor.Type, ActorID: actor.ID,
	})
	if err != nil {
		return out, err
	}
	if err := tx.Commit(ctx); err != nil {
		return out, err
	}

	r = r.WithContext(ctx)
	comment := created.Comment()
	if commentSaved != nil {
		commentSaved(ctx, comment)
	}
	if move != nil {
		h.followRequestMove(r, asked, moved, handoff, run, cancelled, actor, "ask_back")
	}
	current, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: asked.ID, WorkspaceID: ws})
	if err != nil {
		current = asked
	}
	h.publishAskedComment(r, current, comment, created, actor)
	if blocks {
		h.publishBlockerAdded(ctx, ask.later, asked.ID, actor)
	}
	h.publishHandoffsChanged(ws, actor, ask.later.ID, asked.ID)
	out.link, out.reopened, out.waiting = link, move != nil, blocks
	return out, nil
}

func mapNoRows(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return refuse(http.StatusNotFound, "issue_not_found", "the task was deleted")
	}
	return err
}

// publishAskedComment tells the clients of the question and routes it as any
// comment: to the run the reopened step queued, or to a new one.
func (h *Handler) publishAskedComment(r *http.Request, issue db.Issue, comment db.Comment, created db.CreateCommentRow, actor linkActor) {
	ctx := r.Context()
	actorID := uuidToString(actor.ID)
	resp := commentToResponse(comment, nil, nil)
	resp.IssueRevision = created.IssueRevision
	payload := map[string]any{
		"comment":             resp,
		"issue_title":         issue.Title,
		"issue_assignee_type": textToPtr(issue.AssigneeType),
		"issue_assignee_id":   uuidToPtr(issue.AssigneeID),
		"issue_status":        issue.Status,
		"issue_revision":      created.IssueRevision,
	}
	service.AddCommentIssueTouch(payload, created.IssueUpdatedAt, created.IssueLastActivityAt)
	h.publish(protocol.EventCommentCreated, uuidToString(issue.WorkspaceID), actor.Type, actorID, payload)
	h.triggerTasksForComment(ctx, issue, comment, nil, actor.Type, actorID, actor.Originator, nil, commentSteerRequest{})
}

func (h *Handler) publishBlockerAdded(ctx context.Context, issue db.Issue, blocker pgtype.UUID, actor linkActor) {
	current, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID})
	if err != nil {
		return
	}
	resp := issueToResponse(current, h.getIssuePrefix(ctx, current.WorkspaceID))
	h.fillStatusCategory(ctx, current.WorkspaceID, projectaccess.Hidden{}, &resp)
	h.publish(protocol.EventIssueUpdated, uuidToString(current.WorkspaceID), actor.Type, uuidToString(actor.ID), map[string]any{
		"issue": resp, "blockers_changed": true, "blockers_added": []string{uuidToString(blocker)},
		"prev_status": current.Status, "creator_type": current.CreatorType, "creator_id": uuidToString(current.CreatorID),
	})
}

// askNew puts the question in a new task of the studio the asked one was in.
func (h *Handler) askNew(r *http.Request, ask askBack, origin db.IssueHandoff, studio *studioRef, asked db.Issue, exists bool, key string) (askedBack, error) {
	ctx := r.Context()
	var out askedBack
	ws := ask.later.WorkspaceID
	actor := ask.actor
	gone := refuse(http.StatusConflict, "studio_gone", "the studio the task came from is not a studio of this project any more")
	if !ask.later.ProjectID.Valid || studio == nil {
		return out, gone
	}
	project, err := h.Queries.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: ask.later.ProjectID, WorkspaceID: ws})
	if err != nil {
		return out, err
	}
	studios, err := readProjectStudios(ctx, h.Queries, project)
	if err != nil {
		return out, err
	}
	target, err := util.ParseUUID(studio.WorkflowID)
	if _, listed := studios.byWorkflow[studio.WorkflowID]; err != nil || !listed {
		return out, gone
	}
	title, description := firstLineOf(ask.question, 200), ask.question
	if exists {
		identifier := h.getIssuePrefix(ctx, ws) + "-" + strconv.Itoa(int(asked.Number))
		title = asked.Title
		description += "\n\n[" + identifier + "](mention://issue/" + uuidToString(asked.ID) + ")"
	}
	params, err := h.planNewTask(ctx, actor, newTask{
		project: project, studio: target, title: title, description: description, priority: ask.later.Priority,
	})
	if err != nil {
		return out, err
	}
	params.LocksBlockerGraph = true
	def, _, err := issueworkflow.ForIssue(ctx, h.Queries, ws, project.ID, target)
	if err != nil || def == nil {
		return out, cmpErr(err, gone)
	}
	blocks := !issuestatus.IsTerminal(ctx, h.Queries, ws, ask.later.Status)
	var link db.IssueHandoff
	opts := h.newTaskOpts(ctx, ws, actor)
	opts.InTx = func(ctx context.Context, tx pgx.Tx, qtx *db.Queries, issue *db.Issue) error {
		if err := stampWakeupActor(ctx, tx); err != nil {
			return err
		}
		if err := lockLinkKey(ctx, qtx, ws, key); err != nil {
			return err
		}
		if existing, found, err := findLink(ctx, qtx, ws, key, true); err != nil {
			return err
		} else if found && !h.answered(ctx, ws, existing.TargetIssueID) {
			return errAlreadyLinked
		}
		if err := heldUntil(ctx, qtx, *issue, def.HandedStatusKey); err != nil {
			return err
		}
		if blocks {
			if err := service.AddIssueBlocker(ctx, qtx, ws, ask.later.ID, issue.ID, actor.Type, actor.ID); err != nil {
				return err
			}
		}
		link, err = qtx.CreateIssueHandoff(ctx, db.CreateIssueHandoffParams{
			WorkspaceID: ws, Kind: linkQuestion, SourceIssueID: ask.later.ID, TargetIssueID: issue.ID, DedupeKey: key,
			FromStudio:    encodeStudio(studios.of(effectiveWorkflow(ask.later, project))),
			ToStudio:      encodeStudio(studios.of(target)),
			FromStatusKey: ask.later.Status, Question: ask.question,
			ActorType: actor.Type, ActorID: actor.ID,
		})
		return err
	}
	if _, err := h.IssueService.Create(ctx, params, opts); err != nil {
		return out, err
	}
	if blocks {
		h.publishBlockerAdded(ctx, ask.later, link.TargetIssueID, actor)
	}
	h.publishHandoffsChanged(ws, actor, ask.later.ID, link.TargetIssueID)
	out.link, out.created, out.waiting = link, true, blocks
	return out, nil
}

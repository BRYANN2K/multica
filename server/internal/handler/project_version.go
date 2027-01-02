package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// A version is a task, in the studio the project chose, carrying the tasks it
// takes along one road of a repository.

const (
	versionPrepared = "prepared"
	versionArrived  = "arrival"
	versionHotfix   = "hotfix"
	versionCard     = "card"

	maxListedVersions = 20
)

// ── Settings ────────────────────────────────────────────────────────────────

// SetProjectDeliveryRequest is the body of PUT /api/projects/{id}/delivery. A
// field left out is kept.
type SetProjectDeliveryRequest struct {
	// VersionWorkflowID is the studio of a version's task; null is the
	// project's own workflow.
	VersionWorkflowID json.RawMessage `json:"version_workflow_id"`
	// ReopenForbidden: a question back never opens a finished task again, it
	// makes a new one.
	ReopenForbidden *bool `json:"reopen_forbidden"`
}

// SetProjectDelivery is PUT /api/projects/{id}/delivery.
func (h *Handler) SetProjectDelivery(w http.ResponseWriter, r *http.Request) {
	loaded, member, workspaceID, ok := h.loadProjectForWorkflowWrite(w, r)
	if !ok {
		return
	}
	var req SetProjectDeliveryRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<14)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	params := db.SetProjectDeliverySettingsParams{
		ID: loaded.ID, WorkspaceID: loaded.WorkspaceID,
		VersionWorkflowID: loaded.VersionWorkflowID, ReopenForbidden: loaded.ReopenForbidden,
	}
	if req.ReopenForbidden != nil {
		params.ReopenForbidden = *req.ReopenForbidden
	}
	ctx := r.Context()
	if req.VersionWorkflowID != nil {
		var raw *string
		if err := json.Unmarshal(req.VersionWorkflowID, &raw); err != nil {
			writeError(w, http.StatusBadRequest, "invalid version_workflow_id")
			return
		}
		params.VersionWorkflowID = pgtype.UUID{}
		if raw != nil {
			id, ok := parseUUIDOrBadRequest(w, *raw, "version_workflow_id")
			if !ok {
				return
			}
			if _, err := issueworkflow.ChosenWorkflow(ctx, h.Queries, loaded.WorkspaceID, loaded.ID, id); err != nil {
				if errors.Is(err, issueworkflow.ErrWorkflowNotAllowed) {
					writeErrorCode(w, http.StatusBadRequest, "workflow_not_allowed", err.Error())
					return
				}
				writeHandoffError(w, r, err)
				return
			}
			params.VersionWorkflowID = id
		}
	}
	updated, err := h.Queries.SetProjectDeliverySettings(ctx, params)
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	resp := h.publishProjectWorkflowUpdate(r, workspaceID, member, updated)
	h.publishVersionsChanged(updated.WorkspaceID, updated.ID, "member", uuidToString(member.UserID))
	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) publishVersionsChanged(workspaceID, projectID pgtype.UUID, actorType, actorID string) {
	h.publish(protocol.EventProjectVersionsChanged, uuidToString(workspaceID), actorType, actorID,
		map[string]any{"project_id": uuidToString(projectID)})
}

// ── Reading ─────────────────────────────────────────────────────────────────

type versionArrivalResponse struct {
	Branch           string   `json:"branch"`
	PRNumber         int32    `json:"pr_number"`
	MergedAt         string   `json:"merged_at"`
	SkippedBranches  []string `json:"skipped_branches"`
	RevertedByNumber *int32   `json:"reverted_by_number"`
	// VersionID is null for an arrival no version takes.
	VersionID *string `json:"version_id"`
}

type versionTaskResponse struct {
	Issue        handoffIssueRef `json:"issue"`
	PullRequests []int32         `json:"pull_requests"`
}

type versionResponse struct {
	ID         string           `json:"id"`
	ProjectID  string           `json:"project_id"`
	Issue      *handoffIssueRef `json:"issue"`
	Repository string           `json:"repository"`
	// Road is as configured when the version was made.
	Road ReleaseRoad `json:"road"`
	// Origin is prepared, arrival, hotfix or card.
	Origin     string                   `json:"origin"`
	ReleasedAt *string                  `json:"released_at"`
	CreatedAt  string                   `json:"created_at"`
	Arrivals   []versionArrivalResponse `json:"arrivals"`
	Tasks      []versionTaskResponse    `json:"tasks"`
	// PullRequests is everything taken, OtherPullRequests those linked to no
	// task.
	PullRequests      []VersionPull `json:"pull_requests"`
	OtherPullRequests []VersionPull `json:"other_pull_requests"`
	Reverted          []VersionPull `json:"reverted"`
	Since             *string       `json:"since"`
	Until             *string       `json:"until"`
}

type versionBranchResponse struct {
	Branch      string                  `json:"branch"`
	LastArrival *versionArrivalResponse `json:"last_arrival"`
}

// versionWaitingResponse is how far the first branch of a road is ahead of its
// end. Reading it creates nothing.
type versionWaitingResponse struct {
	RoadKey      string            `json:"road_key"`
	From         string            `json:"from"`
	To           string            `json:"to"`
	Since        *string           `json:"since"`
	PullRequests []VersionPull     `json:"pull_requests"`
	Reverted     []VersionPull     `json:"reverted"`
	Tasks        []handoffIssueRef `json:"tasks"`
}

type versionRepositoryResponse struct {
	Repository  string                   `json:"repository"`
	ResourceID  string                   `json:"resource_id"`
	Roads       []ReleaseRoad            `json:"roads"`
	Branches    []versionBranchResponse  `json:"branches"`
	Waiting     []versionWaitingResponse `json:"waiting"`
	OpenVersion *versionResponse         `json:"open_version"`
	// Arrivals that no version takes, newest first.
	OtherArrivals []versionArrivalResponse `json:"other_arrivals"`
}

func arrivalToResponse(a db.VersionArrival) versionArrivalResponse {
	out := versionArrivalResponse{
		Branch: a.Branch, PRNumber: a.PrNumber, MergedAt: timestampToString(a.MergedAt),
		SkippedBranches: append([]string{}, a.SkippedBranches...), VersionID: uuidToPtr(a.VersionID),
	}
	if a.RevertedByNumber.Valid {
		out.RevertedByNumber = &a.RevertedByNumber.Int32
	}
	return out
}

// versionReader resolves the tasks of versions in one read.
type versionReader struct {
	hidden projectaccess.Hidden
	prefix string
	issues map[pgtype.UUID]db.ListHandoffIssuesRow
}

func (h *Handler) newVersionReader(ctx context.Context, workspaceID pgtype.UUID, hidden projectaccess.Hidden, ids []pgtype.UUID) (versionReader, error) {
	out := versionReader{hidden: hidden, prefix: h.getIssuePrefix(ctx, workspaceID), issues: map[pgtype.UUID]db.ListHandoffIssuesRow{}}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := h.Queries.ListHandoffIssues(ctx, db.ListHandoffIssuesParams{WorkspaceID: workspaceID, IssueIds: ids})
	if err != nil {
		return out, err
	}
	for _, row := range rows {
		out.issues[row.ID] = row
	}
	return out, nil
}

// ref is a task the caller may see.
func (v versionReader) ref(id pgtype.UUID) (handoffIssueRef, bool) {
	row, ok := v.issues[id]
	if !ok || !v.hidden.CanSeeProject(row.ProjectID) {
		return handoffIssueRef{}, false
	}
	return handoffIssueRef{
		ID: uuidToString(row.ID), Identifier: v.prefix + "-" + strconv.Itoa(int(row.Number)), Title: row.Title,
		Status: row.Status, ProjectID: uuidToPtr(row.ProjectID), WorkflowID: uuidToPtr(row.WorkflowID),
	}, true
}

func versionIssueIDs(version db.ProjectVersion, content versionContent) []pgtype.UUID {
	ids := []pgtype.UUID{version.IssueID}
	for _, task := range content.Tasks {
		ids = append(ids, task.IssueID)
	}
	return ids
}

func (v versionReader) version(version db.ProjectVersion, arrivals []db.VersionArrival) versionResponse {
	content := decodeVersionContent(version.Content)
	out := versionResponse{
		ID: uuidToString(version.ID), ProjectID: uuidToString(version.ProjectID), Repository: version.Repository,
		Road: decodeRoad(version.Road), Origin: version.Origin, ReleasedAt: timestampToPtr(version.ReleasedAt),
		CreatedAt: timestampToString(version.CreatedAt), Arrivals: []versionArrivalResponse{}, Tasks: []versionTaskResponse{},
		PullRequests: content.PullRequests, OtherPullRequests: []VersionPull{}, Reverted: content.Reverted,
		Since: content.Since, Until: content.Until,
	}
	if ref, ok := v.ref(version.IssueID); ok {
		out.Issue = &ref
	}
	carried := map[int32]bool{}
	for _, task := range content.Tasks {
		for _, n := range task.PullRequests {
			carried[n] = true
		}
		if ref, ok := v.ref(task.IssueID); ok {
			out.Tasks = append(out.Tasks, versionTaskResponse{Issue: ref, PullRequests: task.PullRequests})
		}
	}
	for _, pr := range content.PullRequests {
		if !carried[pr.Number] {
			out.OtherPullRequests = append(out.OtherPullRequests, pr)
		}
	}
	for _, a := range arrivals {
		if a.VersionID == version.ID {
			out.Arrivals = append(out.Arrivals, arrivalToResponse(a))
		}
	}
	// Stored newest first; a version reads from its first step.
	slices.Reverse(out.Arrivals)
	return out
}

// GetProjectVersions is GET /api/projects/{id}/versions: the settings, where
// each repository stands, and the latest versions.
func (h *Handler) GetProjectVersions(w http.ResponseWriter, r *http.Request) {
	project, hidden, ok := h.loadVersionProject(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	resp, err := h.readProjectVersions(ctx, project, hidden)
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) loadVersionProject(w http.ResponseWriter, r *http.Request) (db.Project, projectaccess.Hidden, bool) {
	var none projectaccess.Hidden
	if _, ok := requireUserID(w, r); !ok {
		return db.Project{}, none, false
	}
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return db.Project{}, none, false
	}
	id, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "project id")
	if !ok {
		return db.Project{}, none, false
	}
	project, err := h.Queries.GetProjectInWorkspace(r.Context(), db.GetProjectInWorkspaceParams{ID: id, WorkspaceID: wsUUID})
	if err != nil {
		writeError(w, http.StatusNotFound, "project not found")
		return db.Project{}, none, false
	}
	if !h.requireProjectVisible(w, r, workspaceID, project.ID, http.StatusNotFound, "project not found") {
		return db.Project{}, none, false
	}
	hidden, ok := h.requestHiddenProjects(w, r, workspaceID)
	if !ok {
		return db.Project{}, none, false
	}
	return project, hidden, true
}

type projectVersionsResponse struct {
	VersionWorkflowID *string                     `json:"version_workflow_id"`
	ReopenForbidden   bool                        `json:"reopen_forbidden"`
	Repositories      []versionRepositoryResponse `json:"repositories"`
	Versions          []versionResponse           `json:"versions"`
}

func (h *Handler) readProjectVersions(ctx context.Context, project db.Project, hidden projectaccess.Hidden) (projectVersionsResponse, error) {
	ws := project.WorkspaceID
	out := projectVersionsResponse{
		VersionWorkflowID: uuidToPtr(project.VersionWorkflowID), ReopenForbidden: project.ReopenForbidden,
		Repositories: []versionRepositoryResponse{}, Versions: []versionResponse{},
	}
	versions, err := h.Queries.ListProjectVersions(ctx, db.ListProjectVersionsParams{WorkspaceID: ws, ProjectID: project.ID, MaxRows: maxListedVersions})
	if err != nil {
		return out, err
	}
	repos, err := h.versionRepositories(ctx, ws, project.ID)
	if err != nil {
		return out, err
	}
	type repoRead struct {
		repo     releaseRepository
		arrivals []db.VersionArrival
		open     *db.ProjectVersion
		waiting  []versionContent
	}
	reads := make([]repoRead, len(repos))
	var ids []pgtype.UUID
	for i, repo := range repos {
		read := repoRead{repo: repo}
		if read.arrivals, err = h.Queries.ListVersionArrivals(ctx, db.ListVersionArrivalsParams{WorkspaceID: ws, ProjectID: project.ID, Repository: repo.repo}); err != nil {
			return out, err
		}
		open, err := h.Queries.GetOpenProjectVersion(ctx, db.GetOpenProjectVersionParams{WorkspaceID: ws, ProjectID: project.ID, Repository: repo.repo})
		if err == nil {
			read.open = &open
			ids = append(ids, versionIssueIDs(open, decodeVersionContent(open.Content))...)
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return out, err
		}
		for _, road := range repo.roads {
			since, err := shippedUntil(ctx, h.Queries, repo, read.arrivals, road.last(), pgtype.UUID{})
			if err != nil {
				return out, err
			}
			content, err := computeContent(ctx, h.Queries, repo, road, since, pgtype.Timestamptz{})
			if err != nil {
				return out, err
			}
			for _, task := range content.Tasks {
				ids = append(ids, task.IssueID)
			}
			read.waiting = append(read.waiting, content)
		}
		reads[i] = read
	}
	for _, version := range versions {
		ids = append(ids, versionIssueIDs(version, decodeVersionContent(version.Content))...)
	}
	reader, err := h.newVersionReader(ctx, ws, hidden, ids)
	if err != nil {
		return out, err
	}
	all := []db.VersionArrival{}
	for _, read := range reads {
		all = append(all, read.arrivals...)
		item := versionRepositoryResponse{
			Repository: read.repo.repo, ResourceID: uuidToString(read.repo.resourceID), Roads: read.repo.roads,
			Branches: []versionBranchResponse{}, Waiting: []versionWaitingResponse{}, OtherArrivals: []versionArrivalResponse{},
		}
		for _, branch := range read.repo.roads.branches() {
			b := versionBranchResponse{Branch: branch}
			if at := slices.IndexFunc(read.arrivals, func(a db.VersionArrival) bool { return a.Branch == branch && !a.RevertedByNumber.Valid }); at >= 0 {
				last := arrivalToResponse(read.arrivals[at])
				b.LastArrival = &last
			}
			item.Branches = append(item.Branches, b)
		}
		for i, road := range read.repo.roads {
			content := read.waiting[i]
			waiting := versionWaitingResponse{
				RoadKey: road.Key, From: road.first(), To: road.last(), Since: content.Since,
				PullRequests: content.PullRequests, Reverted: content.Reverted, Tasks: []handoffIssueRef{},
			}
			for _, task := range content.Tasks {
				if ref, ok := reader.ref(task.IssueID); ok {
					waiting.Tasks = append(waiting.Tasks, ref)
				}
			}
			item.Waiting = append(item.Waiting, waiting)
		}
		if read.open != nil {
			open := reader.version(*read.open, read.arrivals)
			item.OpenVersion = &open
		}
		for _, a := range read.arrivals {
			if !a.VersionID.Valid && len(item.OtherArrivals) < maxListedVersions {
				item.OtherArrivals = append(item.OtherArrivals, arrivalToResponse(a))
			}
		}
		out.Repositories = append(out.Repositories, item)
	}
	for _, version := range versions {
		arrivals := all
		// A repository that no longer names roads still shows what arrived.
		if !slices.ContainsFunc(repos, func(repo releaseRepository) bool { return repo.repo == version.Repository }) {
			if arrivals, err = h.Queries.ListVersionArrivalsOfVersion(ctx, version.ID); err != nil {
				return out, err
			}
			slices.Reverse(arrivals)
		}
		out.Versions = append(out.Versions, reader.version(version, arrivals))
	}
	return out, nil
}

// GetIssueVersion is GET /api/issues/{id}/version: the version this task is,
// and the versions that take it.
func (h *Handler) GetIssueVersion(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	hidden, ok := h.requestHiddenProjects(w, r, uuidToString(issue.WorkspaceID))
	if !ok {
		return
	}
	ctx := r.Context()
	resp := struct {
		Version    *versionResponse  `json:"version"`
		IncludedIn []handoffIssueRef `json:"included_in"`
	}{IncludedIn: []handoffIssueRef{}}
	version, err := h.Queries.GetProjectVersionByIssue(ctx, db.GetProjectVersionByIssueParams{WorkspaceID: issue.WorkspaceID, IssueID: issue.ID})
	switch {
	case err == nil:
		read, err := h.readVersion(ctx, version, hidden)
		if err != nil {
			writeHandoffError(w, r, err)
			return
		}
		resp.Version = &read
	case !errors.Is(err, pgx.ErrNoRows):
		writeHandoffError(w, r, err)
		return
	}
	links, err := h.Queries.ListIssueHandoffsOfIssue(ctx, db.ListIssueHandoffsOfIssueParams{WorkspaceID: issue.WorkspaceID, IssueID: issue.ID})
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	var in []pgtype.UUID
	for _, link := range links {
		if link.Kind == linkVersion && link.SourceIssueID == issue.ID {
			in = append(in, link.TargetIssueID)
		}
	}
	reader, err := h.newVersionReader(ctx, issue.WorkspaceID, hidden, in)
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	for _, id := range in {
		if ref, ok := reader.ref(id); ok {
			resp.IncludedIn = append(resp.IncludedIn, ref)
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) readVersion(ctx context.Context, version db.ProjectVersion, hidden projectaccess.Hidden) (versionResponse, error) {
	arrivals, err := h.Queries.ListVersionArrivalsOfVersion(ctx, version.ID)
	if err != nil {
		return versionResponse{}, err
	}
	slices.Reverse(arrivals)
	reader, err := h.newVersionReader(ctx, version.WorkspaceID, hidden, versionIssueIDs(version, decodeVersionContent(version.Content)))
	if err != nil {
		return versionResponse{}, err
	}
	return reader.version(version, arrivals), nil
}

// ── Preparing ───────────────────────────────────────────────────────────────

// PrepareVersionRequest is the body of POST /api/projects/{id}/versions.
type PrepareVersionRequest struct {
	// Repository is owner/name; needed when several repositories name roads.
	Repository string `json:"repository"`
	// RoadKey is the road to take; the advised one by default.
	RoadKey     string `json:"road_key"`
	Title       string `json:"title"`
	Description string `json:"description"`
}

type prepareVersionResponse struct {
	Created bool            `json:"created"`
	Issue   IssueResponse   `json:"issue"`
	Version versionResponse `json:"version"`
}

// PrepareVersion is POST /api/projects/{id}/versions: a version task carrying
// what is ready on the road. One version of a repository is open at a time, so
// preparing twice gives the same one.
func (h *Handler) PrepareVersion(w http.ResponseWriter, r *http.Request) {
	if !h.allowCheckinWrite(w, r) {
		return
	}
	r = h.withWakeupActor(r)
	project, hidden, ok := h.loadVersionProject(w, r)
	if !ok {
		return
	}
	actor, ok := h.requestLinkActor(w, r, project.WorkspaceID)
	if !ok {
		return
	}
	var req PrepareVersionRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxHandoffRequestBytes)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	ctx := r.Context()
	var version db.ProjectVersion
	var created bool
	var err error
	for attempt := 1; ; attempt++ {
		version, created, err = h.prepareVersion(ctx, project, actor, req)
		if !errors.Is(err, errAlreadyLinked) || attempt >= handoffWriteRetries {
			break
		}
	}
	var open *versionOpenError
	if errors.As(err, &open) {
		read, readErr := h.readVersion(ctx, open.version, hidden)
		if readErr == nil {
			writeJSON(w, http.StatusConflict, map[string]any{"code": "version_open", "error": open.Error(), "version": read})
			return
		}
		err = readErr
	}
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	read, err := h.readVersion(ctx, version, hidden)
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: version.IssueID, WorkspaceID: project.WorkspaceID})
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	if !hidden.CanSeeProject(issue.ProjectID) {
		writeError(w, http.StatusNotFound, "issue not found")
		return
	}
	resp := issueToResponse(issue, h.getIssuePrefix(ctx, issue.WorkspaceID))
	h.fillStatusCategory(ctx, issue.WorkspaceID, hidden, &resp)
	status := http.StatusOK
	if created {
		status = http.StatusCreated
	}
	writeJSON(w, status, prepareVersionResponse{Created: created, Issue: resp, Version: read})
}

// versionOpenError: another road of the repository has a version open.
type versionOpenError struct{ version db.ProjectVersion }

func (e *versionOpenError) Error() string {
	return "another version of this repository is still open on the road " + decodeRoad(e.version.Road).Key
}

// chooseRoad picks the repository and road a request names.
func chooseRoad(repos []releaseRepository, repository, roadKey string) (releaseRepository, ReleaseRoad, error) {
	var none releaseRepository
	if len(repos) == 0 {
		return none, ReleaseRoad{}, refuse(http.StatusConflict, "no_release_roads", "no repository of this project names the roads of its versions")
	}
	at := 0
	if repository = strings.ToLower(strings.TrimSpace(repository)); repository != "" {
		at = slices.IndexFunc(repos, func(r releaseRepository) bool { return r.repo == repository })
		if at < 0 {
			return none, ReleaseRoad{}, refuse(http.StatusBadRequest, "unknown_repository", "repository is not one of this project that names roads")
		}
	} else if slices.ContainsFunc(repos, func(r releaseRepository) bool { return r.repo != repos[0].repo }) {
		return none, ReleaseRoad{}, refuse(http.StatusBadRequest, "repository_required", "several repositories of this project name roads: say which")
	}
	repo := repos[at]
	if roadKey = strings.TrimSpace(roadKey); roadKey != "" {
		road, ok := repo.roads.byKey(roadKey)
		if !ok {
			return none, ReleaseRoad{}, refuse(http.StatusBadRequest, "unknown_road", "the repository has no road "+roadKey)
		}
		return repo, road, nil
	}
	road, ok := repo.roads.advised()
	if !ok {
		return none, ReleaseRoad{}, refuse(http.StatusBadRequest, "road_required", "no road is advised: say which")
	}
	return repo, road, nil
}

func (h *Handler) prepareVersion(ctx context.Context, project db.Project, actor linkActor, req PrepareVersionRequest) (db.ProjectVersion, bool, error) {
	var none db.ProjectVersion
	ws := project.WorkspaceID
	if project.ArchivedAt.Valid {
		return none, false, refuse(http.StatusConflict, "project_archived", "the project is archived")
	}
	repos, err := h.versionRepositories(ctx, ws, project.ID)
	if err != nil {
		return none, false, err
	}
	repo, road, err := chooseRoad(repos, req.Repository, req.RoadKey)
	if err != nil {
		return none, false, err
	}
	openOf := func(q *db.Queries) (db.ProjectVersion, error) {
		return q.GetOpenProjectVersion(ctx, db.GetOpenProjectVersionParams{WorkspaceID: ws, ProjectID: project.ID, Repository: repo.repo})
	}
	existing := func(q *db.Queries) (db.ProjectVersion, bool, error) {
		open, err := openOf(q)
		if errors.Is(err, pgx.ErrNoRows) {
			return none, false, nil
		}
		if err != nil {
			return none, false, err
		}
		if decodeRoad(open.Road).Key != road.Key {
			return none, false, &versionOpenError{version: open}
		}
		return open, true, nil
	}
	if open, found, err := existing(h.Queries); err != nil || found {
		return open, false, err
	}
	arrivals, err := h.Queries.ListVersionArrivals(ctx, db.ListVersionArrivalsParams{WorkspaceID: ws, ProjectID: project.ID, Repository: repo.repo})
	if err != nil {
		return none, false, err
	}
	since, err := shippedUntil(ctx, h.Queries, repo, arrivals, road.last(), pgtype.UUID{})
	if err != nil {
		return none, false, err
	}
	content, err := computeContent(ctx, h.Queries, repo, road, since, pgtype.Timestamptz{})
	if err != nil {
		return none, false, err
	}
	write := versionWrite{project: project, repo: repo, road: road, origin: versionPrepared, content: content, actorType: actor.Type, actorID: actor.ID}

	// A card the release line made for a hop of the road is the version's task.
	for i := 1; i < len(road.Branches); i++ {
		card, found, err := h.promotionCard(ctx, project, repo, road.Branches[i-1].Branch, road.Branches[i].Branch)
		if err != nil {
			return none, false, err
		}
		if !found {
			continue
		}
		write.origin = versionCard
		version, err := h.adoptCard(ctx, write, card)
		return version, false, err
	}
	if content.empty() {
		return none, false, refuse(http.StatusConflict, "nothing_to_release", "nothing was merged into "+road.first()+" since the last version")
	}

	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = road.first() + " → " + road.last() + " · " + time.Now().UTC().Format(time.DateOnly)
	}
	params, err := h.planNewTask(ctx, actor, newTask{
		project: project, studio: project.VersionWorkflowID, laneKey: road.LaneKey,
		title: title, description: sanitizeNullBytes(req.Description),
	})
	if err != nil {
		return none, false, err
	}
	// The version moves when it arrives somewhere, not when its pull requests
	// merge.
	params.PRAutoCompleteDisabled = true
	var version db.ProjectVersion
	opts := h.newTaskOpts(ctx, ws, actor)
	opts.InTx = func(ctx context.Context, tx pgx.Tx, qtx *db.Queries, issue *db.Issue) error {
		if err := stampWakeupActor(ctx, tx); err != nil {
			return err
		}
		if err := lockVersions(ctx, qtx, project, repo.repo); err != nil {
			return err
		}
		if _, err := openOf(qtx); !errors.Is(err, pgx.ErrNoRows) {
			return cmpErr(err, errAlreadyLinked)
		}
		if err := setNewTaskLane(ctx, qtx, issue, road.LaneKey); err != nil {
			return err
		}
		write.issue = *issue
		version, err = h.writeVersion(ctx, qtx, write)
		return err
	}
	if _, err := h.IssueService.Create(ctx, params, opts); err != nil {
		return none, false, err
	}
	h.publishVersionsChanged(ws, project.ID, actor.Type, uuidToString(actor.ID))
	h.publishHandoffsChanged(ws, actor, version.IssueID)
	return version, true, nil
}

// versionWrite is a version about to be recorded on a task.
type versionWrite struct {
	project    db.Project
	repo       releaseRepository
	road       ReleaseRoad
	issue      db.Issue
	origin     string
	content    versionContent
	releasedAt pgtype.Timestamptz
	actorType  string
	actorID    pgtype.UUID
}

func (h *Handler) writeVersion(ctx context.Context, q *db.Queries, write versionWrite) (db.ProjectVersion, error) {
	road, err := json.Marshal(write.road)
	if err != nil {
		return db.ProjectVersion{}, err
	}
	content, err := json.Marshal(write.content)
	if err != nil {
		return db.ProjectVersion{}, err
	}
	version, err := q.CreateProjectVersion(ctx, db.CreateProjectVersionParams{
		WorkspaceID: write.project.WorkspaceID, ProjectID: write.project.ID, IssueID: write.issue.ID,
		Repository: write.repo.repo, Road: road, Content: content, Origin: write.origin, ReleasedAt: write.releasedAt,
		CreatedByType: write.actorType, CreatedByID: write.actorID,
	})
	if err != nil {
		return db.ProjectVersion{}, err
	}
	return version, h.linkVersionTasks(ctx, q, write.project, write.issue, write.content, write.actorType, write.actorID)
}

func lockVersions(ctx context.Context, q *db.Queries, project db.Project, repo string) error {
	return q.LockIssueHandoffKey(ctx, "versions:"+uuidToString(project.WorkspaceID)+":"+uuidToString(project.ID)+":"+repo)
}

// promotionCard is the open card of the release line for one hop.
func (h *Handler) promotionCard(ctx context.Context, project db.Project, repo releaseRepository, from, to string) (db.Issue, bool, error) {
	card, err := h.Queries.FindPromotionCard(ctx, db.FindPromotionCardParams{
		WorkspaceID: project.WorkspaceID, ProjectID: project.ID, Promotion: repo.repo + " " + from + " " + to,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return db.Issue{}, false, nil
	}
	return card, err == nil, err
}

// adoptCard records an existing card as the version's task.
func (h *Handler) adoptCard(ctx context.Context, write versionWrite, card db.Issue) (db.ProjectVersion, error) {
	var none db.ProjectVersion
	tx, err := h.beginWakeupWrite(ctx)
	if err != nil {
		return none, err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if err := lockVersions(ctx, qtx, write.project, write.repo.repo); err != nil {
		return none, err
	}
	if _, err := qtx.GetOpenProjectVersion(ctx, db.GetOpenProjectVersionParams{
		WorkspaceID: write.project.WorkspaceID, ProjectID: write.project.ID, Repository: write.repo.repo,
	}); !errors.Is(err, pgx.ErrNoRows) {
		return none, cmpErr(err, errAlreadyLinked)
	}
	write.issue = card
	version, err := h.writeVersion(ctx, qtx, write)
	if err != nil {
		return none, err
	}
	if err := disableAutoComplete(ctx, qtx, card, write.actorType, write.actorID); err != nil {
		return none, err
	}
	if err := tx.Commit(ctx); err != nil {
		return none, err
	}
	h.publishVersionsChanged(write.project.WorkspaceID, write.project.ID, write.actorType, uuidToString(write.actorID))
	return version, nil
}

func disableAutoComplete(ctx context.Context, q *db.Queries, issue db.Issue, actorType string, actorID pgtype.UUID) error {
	return q.SetIssuePRAutoCompleteDisabled(ctx, db.SetIssuePRAutoCompleteDisabledParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, AutoCompleteDisabled: true,
		UpdatedByType: strToText(actorType), UpdatedByID: actorID,
	})
}

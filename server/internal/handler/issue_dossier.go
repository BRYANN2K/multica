package handler

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/multica-ai/multica/server/internal/dossier"
	"github.com/multica-ai/multica/server/internal/fieldlimit"
	"github.com/multica-ai/multica/server/internal/logger"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// A task's dossier is its description in sections (internal/dossier). These
// endpoints read it with who wrote each section, and write one section without
// touching the others: under the issue's row lock, refused when the section is
// not the one the writer read. Nothing here rewrites the whole description.

const (
	dossierStartMetadataKey = "dossier_start"
	maxDossierRequestBytes  = 1 << 20
)

type dossierSectionResponse struct {
	Key     string `json:"key"`
	Title   string `json:"title"`
	Kind    string `json:"kind"`
	Content string `json:"content"`
	// Version is sent back as base_version to write the section.
	Version       string  `json:"version"`
	UpdatedAt     string  `json:"updated_at,omitempty"`
	UpdatedByType *string `json:"updated_by_type"`
	UpdatedByID   *string `json:"updated_by_id"`
}

type dossierResponse struct {
	IssueID  string `json:"issue_id"`
	Revision int64  `json:"revision"`
	StartKey string `json:"start_key,omitempty"`
	// Areas are what an audit was asked to look at.
	Areas    []string                 `json:"areas,omitempty"`
	Preamble string                   `json:"preamble"`
	Sections []dossierSectionResponse `json:"sections"`
}

type dossierVersion struct {
	Revision      int64   `json:"revision"`
	Content       string  `json:"content"`
	UpdatedAt     string  `json:"updated_at"`
	UpdatedByType *string `json:"updated_by_type"`
	UpdatedByID   *string `json:"updated_by_id"`
}

// dossierHistory is the description's kept revisions, oldest first, ending with
// what it says now.
func (h *Handler) dossierHistory(r *http.Request, issue db.Issue) ([]db.ListIssueDescriptionRevisionsRow, error) {
	rows, err := h.Queries.ListIssueDescriptionRevisions(r.Context(), issue.ID)
	if err != nil {
		return nil, err
	}
	if n := len(rows); n == 0 || rows[n-1].Revision < issue.DescriptionRevision {
		rows = append(rows, db.ListIssueDescriptionRevisionsRow{
			Revision: issue.DescriptionRevision, Content: issue.Description.String, CreatedAt: issue.UpdatedAt,
		})
	}
	return rows, nil
}

// sectionVersions are the texts a section had, oldest first, each with the
// write that made it. The first kept one is the creator's when nobody else is
// named.
func sectionVersions(issue db.Issue, history []db.ListIssueDescriptionRevisionsRow, key string) []dossierVersion {
	var out []dossierVersion
	last, there := "", false
	for i, row := range history {
		section, ok := dossier.Parse(row.Content).Section(key)
		if !ok {
			there = false
			continue
		}
		if there && dossier.Same(section.Body, last) {
			continue
		}
		last, there = section.Body, true
		version := dossierVersion{
			Revision: row.Revision, Content: section.Body, UpdatedAt: timestampToString(row.CreatedAt),
			UpdatedByType: textToPtr(row.AuthorType), UpdatedByID: uuidToPtr(row.AuthorID),
		}
		if i == 0 && !row.AuthorID.Valid && issue.CreatorID.Valid {
			version.UpdatedAt = timestampToString(issue.CreatedAt)
			version.UpdatedByType, version.UpdatedByID = &issue.CreatorType, uuidToPtr(issue.CreatorID)
		}
		out = append(out, version)
	}
	return out
}

func sectionResponse(section dossier.Section, versions []dossierVersion) dossierSectionResponse {
	out := dossierSectionResponse{
		Key: section.Key, Title: section.Title, Kind: section.Kind, Content: section.Body, Version: dossier.Version(section.Body),
	}
	// An empty section as first laid out was written by nobody.
	if n := len(versions); n > 0 && (n > 1 || strings.TrimSpace(section.Body) != "") {
		last := versions[n-1]
		out.UpdatedAt, out.UpdatedByType, out.UpdatedByID = last.UpdatedAt, last.UpdatedByType, last.UpdatedByID
	}
	return out
}

// GetIssueDossier is GET /api/issues/{id}/dossier.
func (h *Handler) GetIssueDossier(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	h.writeDossier(w, r, h.flushIssueDescriptionCollab(r, issue))
}

func (h *Handler) writeDossier(w http.ResponseWriter, r *http.Request, issue db.Issue) {
	history, err := h.dossierHistory(r, issue)
	if err != nil {
		slog.Warn("GetIssueDossier history failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the dossier")
		return
	}
	read := dossier.Parse(issue.Description.String)
	resp := dossierResponse{
		IssueID: uuidToString(issue.ID), Revision: issue.DescriptionRevision, Preamble: read.Preamble,
		Sections: []dossierSectionResponse{},
	}
	metadata := parseIssueMetadata(issue.Metadata)
	resp.StartKey, _ = metadata[dossierStartMetadataKey].(string)
	if areas, _ := metadata[dossierAreasMetadataKey].(string); areas != "" {
		resp.Areas = strings.Split(areas, ",")
	}
	for _, section := range read.Sections {
		resp.Sections = append(resp.Sections, sectionResponse(section, sectionVersions(issue, history, section.Key)))
	}
	writeJSON(w, http.StatusOK, resp)
}

// ListIssueDossierVersions is GET /api/issues/{id}/dossier/sections/{key}/versions,
// newest first.
func (h *Handler) ListIssueDossierVersions(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	issue = h.flushIssueDescriptionCollab(r, issue)
	history, err := h.dossierHistory(r, issue)
	if err != nil {
		slog.Warn("ListIssueDossierVersions failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the dossier")
		return
	}
	versions := sectionVersions(issue, history, chi.URLParam(r, "key"))
	out := make([]dossierVersion, 0, len(versions))
	for i := len(versions) - 1; i >= 0; i-- {
		out = append(out, versions[i])
	}
	writeJSON(w, http.StatusOK, map[string]any{"versions": out})
}

type writeDossierSectionRequest struct {
	// Mode is "set" (the default), "append", "finding", "objection", "answer" or
	// "settle". The words of an objection and of its answer are the content; who
	// says them is the caller.
	Mode    string `json:"mode"`
	Content string `json:"content"`
	// What the writer read: its version, or its text. Without either, set
	// writes only a section that is empty.
	BaseVersion *string `json:"base_version"`
	Base        *string `json:"base"`
	// Title and Kind create a section the dossier does not have yet.
	Title   string           `json:"title"`
	Kind    string           `json:"kind"`
	Finding *dossier.Finding `json:"finding"`
	// Objection is the number of the one to answer or settle.
	Objection int `json:"objection"`
}

// dossierWriter is who makes a write, as the server knows them.
type dossierWriter struct {
	name  string
	agent bool
}

type dossierWriteError struct {
	status  int
	code    string
	message string
	// current is the section as it is, for a writer who was behind.
	current *dossier.Section
}

func (e *dossierWriteError) Error() string { return e.message }

// dossierAdded names what a write put in a section: a finding, or the number of
// an objection.
type dossierAdded struct {
	finding   string
	objection int
}

// applyDossierWrite is the description after one write of a section, and what
// it added.
func applyDossierWrite(description, key string, req writeDossierSectionRequest, by dossierWriter) (string, dossierAdded, error) {
	var added dossierAdded
	refused := func(status int, code, message string) error {
		return &dossierWriteError{status: status, code: code, message: message}
	}
	read := dossier.Parse(description)
	section, exists := read.Section(key)
	if !exists && strings.TrimSpace(req.Title) == "" {
		return "", added, refused(http.StatusNotFound, "section_not_found", "the dossier has no section "+key+"; a title creates it")
	}
	var body string
	var err error
	switch req.Mode {
	case "", "set":
		if body, err = dossier.Clean(req.Content); err != nil {
			break
		}
		// An agent settles an objection; it does not write over one.
		if by.agent {
			body = dossier.KeepObjections(section.Body, body)
		}
		if !exists || dossier.Same(section.Body, body) {
			break
		}
		behind := false
		switch {
		case req.BaseVersion != nil:
			behind = *req.BaseVersion != dossier.Version(section.Body)
		case req.Base != nil:
			behind = !dossier.Same(*req.Base, section.Body)
		default:
			behind = strings.TrimSpace(section.Body) != ""
		}
		if behind {
			return "", added, &dossierWriteError{status: http.StatusConflict, code: "section_changed",
				message: "the section changed since it was read; read it again and write over what it says now", current: &section}
		}
	case "append":
		var more string
		if more, err = dossier.Clean(req.Content); err != nil {
			break
		}
		if more == "" {
			return "", added, refused(http.StatusBadRequest, "invalid_content", "nothing to add")
		}
		body = more
		if section.Body != "" {
			body = section.Body + "\n\n" + more
		}
	case "finding":
		if req.Finding == nil {
			return "", added, refused(http.StatusBadRequest, "invalid_content", "a finding is required")
		}
		body, added.finding, err = dossier.AddFinding(section.Body, *req.Finding)
		req.Kind = "findings"
	case "objection", "answer", "settle":
		if !exists {
			return "", added, refused(http.StatusNotFound, "section_not_found", "the dossier has no section "+key)
		}
		if req.Mode == "objection" {
			body, added.objection, err = dossier.AddObjection(section.Body, by.name, req.Content)
			break
		}
		var found bool
		if req.Mode == "answer" {
			body, found, err = dossier.AnswerObjection(section.Body, req.Objection, by.name, req.Content)
		} else {
			body, found = dossier.SettleObjection(section.Body, req.Objection)
		}
		if err != nil {
			break
		}
		if !found {
			return "", added, refused(http.StatusNotFound, "objection_not_found", fmt.Sprintf("the section has no objection %d", req.Objection))
		}
		added.objection = req.Objection
	default:
		return "", added, refused(http.StatusBadRequest, "invalid_mode", "mode is set, append, finding, objection, answer or settle")
	}
	if err != nil {
		return "", added, refused(http.StatusBadRequest, "invalid_content", err.Error())
	}
	if !exists {
		out, err := dossier.Add(description, key, req.Title, req.Kind, body)
		if err != nil {
			return "", added, refused(http.StatusBadRequest, "invalid_content", err.Error())
		}
		return out, added, nil
	}
	if dossier.Same(section.Body, body) {
		return description, added, nil
	}
	out, _ := dossier.Replace(description, key, body)
	return out, added, nil
}

func writeDossierError(w http.ResponseWriter, err *dossierWriteError) {
	body := map[string]any{"error": err.message, "code": err.code}
	if err.current != nil {
		body["content"], body["version"] = err.current.Body, dossier.Version(err.current.Body)
	}
	writeJSON(w, err.status, body)
}

// WriteIssueDossierSection is PUT /api/issues/{id}/dossier/sections/{key}.
func (h *Handler) WriteIssueDossierSection(w http.ResponseWriter, r *http.Request) {
	r = h.withWakeupActor(r)
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	key := chi.URLParam(r, "key")
	var req writeDossierSectionRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxDossierRequestBytes)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Content = sanitizeNullBytes(req.Content)
	ctx := r.Context()
	actorType, actorID := h.resolveActor(r, requestUserID(r), uuidToString(issue.WorkspaceID))
	by := dossierWriter{agent: actorType == "agent"}
	if req.Mode == "objection" || req.Mode == "answer" {
		by.name = h.actorDisplayName(ctx, issue.WorkspaceID, actorType, parseUUID(actorID))
	}
	// What people are typing into the live description reaches the row first,
	// so the check below is against it and nothing typed is lost.
	client := h.issueCollab(ctx)
	if client != nil {
		issue = h.flushIssueDescriptionForAgent(ctx, issue)
	}
	failed := func(err error) {
		slog.Error("write dossier section failed", append(logger.RequestAttrs(r), "issue_id", uuidToString(issue.ID), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to write the section; nothing was changed")
	}
	tx, err := h.beginWakeupWrite(ctx)
	if err != nil {
		failed(err)
		return
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	current, err := qtx.LockIssueForDescriptionUpdate(ctx, db.LockIssueForDescriptionUpdateParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID})
	if err != nil {
		if isNotFound(err) {
			writeError(w, http.StatusNotFound, "issue not found")
		} else {
			failed(err)
		}
		return
	}
	content, added, err := applyDossierWrite(current.Description.String, key, req, by)
	if err != nil {
		writeDossierError(w, err.(*dossierWriteError))
		return
	}
	updated := current
	if content != current.Description.String {
		if writeIfFieldTooLong(w, fieldlimit.CheckIssueDescription(content, current.Description.String)) {
			return
		}
		if err := checkPersonObjections(ctx, qtx, current, content); err != nil {
			if !writeIssueWorkflowError(w, err) {
				failed(err)
			}
			return
		}
		updated, err = qtx.UpdateIssue(ctx, descriptionOnlyParams(current, content, h.wakeupSourceTaskID(r)))
		if err == nil {
			err = recordIssueDescriptionRevision(ctx, qtx, current, updated)
		}
		if err == nil {
			err = tx.Commit(ctx)
		}
		if err != nil {
			failed(err)
			return
		}
		if client != nil {
			h.syncIssueDescriptionCollab(r, client, current, updated, actorType, actorID)
		}
		h.publishIssueDescriptionUpdated(ctx, current, updated, actorType, actorID, nil)
	}
	section, ok := dossier.Parse(updated.Description.String).Section(key)
	if !ok {
		failed(nil)
		return
	}
	resp := sectionResponse(section, nil)
	if updated.DescriptionRevision != current.DescriptionRevision {
		resp.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
		resp.UpdatedByType, resp.UpdatedByID = &actorType, &actorID
	}
	writeJSON(w, http.StatusOK, map[string]any{"section": resp, "revision": updated.DescriptionRevision, "finding_id": added.finding, "objection": added.objection})
}

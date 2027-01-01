package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// What follows a merge, as a workflow says it.
//
//   - A workflow may name the step merged tasks enter, and the step for a merge
//     that publishes: one into the release branch its project's repository
//     names. The task goes there and the step's handler starts.
//   - A merge that publishes without carrying a task of its own (a "dev into
//     main") gets one, on that same step, so that nothing goes online unseen.

// moveAfterMergeTries covers a task someone writes on while its merge arrives.
const moveAfterMergeTries = 3

type afterMerge struct {
	target string
	// steps are those where a merged task holds nobody.
	steps []string
	// past: the task already is where merges lead, or further.
	past bool
}

func notePullRequestBase(ctx context.Context, q *db.Queries, prID pgtype.UUID, base string) error {
	base = strings.TrimSpace(base)
	if base == "" {
		// A machine that does not know of bases keeps what another one said.
		return nil
	}
	return q.SetGitHubPullRequestBaseRef(ctx, db.SetGitHubPullRequestBaseRefParams{ID: prID, BaseRef: base})
}

// workflowAfterMerge reads where the task's workflow sends it after a merge.
// Nothing is returned when the workflow does not say, or for a sub-task merged
// by its parent's pull request: the parent goes through those steps for both.
func (h *Handler) workflowAfterMerge(ctx context.Context, issue db.Issue) (afterMerge, error) {
	def, _, err := issueworkflow.ForIssue(ctx, h.Queries, issue.WorkspaceID, issue.ProjectID, issue.WorkflowID)
	if err != nil || def == nil || def.AfterMerge == (issueworkflow.AfterMerge{}) {
		return afterMerge{}, err
	}
	if issue.ParentIssueID.Valid {
		shared, err := h.Queries.IssueSharesPullRequestWithParent(ctx, db.IssueSharesPullRequestWithParentParams{
			IssueID: issue.ID, ParentIssueID: issue.ParentIssueID,
		})
		if err != nil || shared {
			return afterMerge{}, err
		}
	}
	released := false
	if def.ReleasedStatusKey != "" {
		if released, err = h.publishes(ctx, issue); err != nil {
			return afterMerge{}, err
		}
	}
	target := def.AfterMergeTarget(released)
	if target == "" {
		return afterMerge{}, nil
	}
	return afterMerge{
		target: def.RedirectSkipped(issue.LaneKey.String, issue.Status, target),
		past:   def.PastMerge(issue.Status),
		steps:  def.MergedSteps(),
	}, nil
}

// publishes reports whether one of the task's pull requests goes into the
// branch its project publishes from.
func (h *Handler) publishes(ctx context.Context, issue db.Issue) (bool, error) {
	if !issue.ProjectID.Valid {
		return false, nil
	}
	repos, err := h.releaseRepositories(ctx, issue.WorkspaceID)
	if err != nil {
		return false, err
	}
	prs, err := h.Queries.ListIssuePullRequestBases(ctx, issue.ID)
	if err != nil {
		return false, err
	}
	for _, repo := range repos {
		if repo.projectID != issue.ProjectID {
			continue
		}
		for _, pr := range prs {
			if repo.takes(pr.RepoOwner, pr.RepoName, pr.BaseRef) {
				return true, nil
			}
		}
	}
	return false, nil
}

// moveAfterMerge puts a merged task on the step its workflow names and starts
// that step.
func (h *Handler) moveAfterMerge(ctx context.Context, issue db.Issue, d prAutoCompleteDecision) {
	// Noted before the move, whose write releases the tasks that waited.
	if err := h.Queries.SetIssueMergedSteps(ctx, db.SetIssueMergedStepsParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, Steps: d.MergedSteps,
	}); err != nil {
		slog.Warn("after merge: the tasks behind it keep waiting", "err", err, "issue_id", uuidToString(issue.ID))
	}
	from := issue.Status
	why := map[string]any{"pull_requests": prNumberList(d.PRs)}
	for range moveAfterMergeTries {
		_, moved, err := h.moveByWorkflowBecause(ctx, issue, d.Target, "pr_automation", why)
		if err != nil {
			slog.Warn("after merge: move failed", "err", err, "issue_id", uuidToString(issue.ID))
			return
		}
		if moved {
			return
		}
		if issue, err = h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID}); err != nil || issue.Status != from {
			// Someone changed the status since the decision; their write wins.
			return
		}
	}
	slog.Warn("after merge: the task kept changing, it was not moved", "issue_id", uuidToString(issue.ID))
}

// releaseRepository is a repository with the branch its project publishes from.
type releaseRepository struct {
	projectID    pgtype.UUID
	repo, branch string
	since        pgtype.Timestamptz
}

func (r releaseRepository) takes(owner, name, base string) bool {
	return base != "" && base == r.branch && strings.EqualFold(r.repo, owner+"/"+name)
}

func (h *Handler) releaseRepositories(ctx context.Context, workspaceID pgtype.UUID) ([]releaseRepository, error) {
	rows, err := h.Queries.ListReleaseRepositories(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	out := make([]releaseRepository, 0, len(rows))
	for _, row := range rows {
		var ref githubRepoRef
		if json.Unmarshal(row.ResourceRef, &ref) != nil {
			continue
		}
		if repo := repositoryPath(ref.URL); repo != "" {
			out = append(out, releaseRepository{projectID: row.ProjectID, repo: repo, branch: ref.ReleaseBranch, since: row.ReleaseBranchSince})
		}
	}
	return out, nil
}

// repositoryPath is the owner/name a git address ends with.
func repositoryPath(address string) string {
	address = strings.TrimSuffix(strings.TrimRight(strings.TrimSpace(address), "/"), ".git")
	parts := strings.FieldsFunc(address, func(r rune) bool { return r == '/' || r == ':' })
	if len(parts) < 2 {
		return ""
	}
	return strings.Join(parts[len(parts)-2:], "/")
}

// noteRelease acts on a pull request that has just been merged: when that
// publishes a project and no task of it carries the release, it creates one on
// the step the workflow names. by is the member whose machine saw the merge,
// when one did.
func (h *Handler) noteRelease(ctx context.Context, pr db.GithubPullRequest, by pgtype.UUID) {
	if err := h.createRelease(ctx, pr, by); err != nil {
		slog.Warn("release: no task created", "err", err, "pull_request_id", uuidToString(pr.ID))
	}
}

func (h *Handler) createRelease(ctx context.Context, pr db.GithubPullRequest, by pgtype.UUID) error {
	repos, err := h.releaseRepositories(ctx, pr.WorkspaceID)
	if err != nil || len(repos) == 0 {
		return err
	}
	// The row of the upsert was read before its base was stored.
	if pr, err = h.Queries.GetGitHubPullRequestByID(ctx, pr.ID); err != nil {
		return err
	}
	for _, repo := range repos {
		if !repo.takes(pr.RepoOwner, pr.RepoName, pr.BaseRef.String) {
			continue
		}
		def, project, err := issueworkflow.ForProject(ctx, h.Queries, pr.WorkspaceID, repo.projectID)
		if err != nil {
			return err
		}
		if def == nil || def.ReleasedStatusKey == "" {
			continue
		}
		carried, err := h.releaseCarried(ctx, pr, repo.projectID, def.ReleasedStatusKey)
		if err != nil || carried {
			return err
		}
		taken, err := h.Queries.NotePullRequestRelease(ctx, db.NotePullRequestReleaseParams{ID: pr.ID, Since: repo.since})
		if err != nil || taken == 0 {
			return err
		}
		return h.openReleaseTask(ctx, pr, project, def.ReleasedStatusKey, by)
	}
	return nil
}

// releaseCarried reports whether a task of the project already stands for this
// release: one the merge put on the step, or one someone follows by hand.
func (h *Handler) releaseCarried(ctx context.Context, pr db.GithubPullRequest, projectID pgtype.UUID, step string) (bool, error) {
	ids, err := h.Queries.ListIssueIDsForPullRequest(ctx, pr.ID)
	if err != nil {
		return false, err
	}
	resolver := issuestatus.NewResolver(pr.WorkspaceID)
	for _, id := range ids {
		issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: id, WorkspaceID: pr.WorkspaceID})
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return false, err
		}
		if issue.ProjectID != projectID {
			continue
		}
		if issue.Status == step {
			return true, nil
		}
		switch resolver.Effective(ctx, h.issueStatusCatalog(), issue.Status) {
		case issuestatus.Done, issuestatus.Cancelled:
			continue
		}
		byHand, err := h.Queries.GetIssuePRAutoCompleteDisabled(ctx, issue.ID)
		if err != nil || byHand {
			return byHand, err
		}
	}
	return false, nil
}

func (h *Handler) openReleaseTask(ctx context.Context, pr db.GithubPullRequest, project db.Project, step string, by pgtype.UUID) error {
	person := h.workflowPerson(ctx, db.Issue{WorkspaceID: pr.WorkspaceID, CreatorType: "member", CreatorID: by}, project)
	if !person.Valid {
		return errors.New("no member to create the task for")
	}
	prefix := h.getIssuePrefix(ctx, pr.WorkspaceID)
	created, err := h.IssueService.Create(ctx, service.IssueCreateParams{
		WorkspaceID: pr.WorkspaceID, ProjectID: project.ID,
		Title: pr.Title, Description: pgtype.Text{String: pr.HtmlUrl, Valid: true},
		Status: step, Priority: "none",
		CreatorType: "member", CreatorID: person,
		// Two releases often have the same title.
		AllowDuplicate: true,
	}, service.IssueCreateOpts{
		ActorID: uuidToString(person),
		BroadcastPayload: func(issue db.Issue, _ []db.Attachment, _ []db.IssueLabel) map[string]any {
			return map[string]any{"issue": issueToResponse(issue, prefix)}
		},
	})
	if err != nil {
		return err
	}
	if _, err := h.Queries.LinkIssueToPullRequestManually(ctx, db.LinkIssueToPullRequestManuallyParams{
		IssueID: created.Issue.ID, PullRequestID: pr.ID, LinkedByID: person,
	}); err != nil {
		slog.Warn("release: link the pull request failed", "err", err, "issue_id", uuidToString(created.Issue.ID))
	}
	// Entering the step it was created on hands it over and starts its run.
	_, _, err = h.moveByWorkflow(ctx, created.Issue, step, "release")
	return err
}

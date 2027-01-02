package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"regexp"
	"slices"
	"strconv"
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
//   - A repository that names the roads of its versions works with versions
//     instead (version_arrival.go): its promotions move the version's task and
//     none of the tasks they carry.

// moveAfterMergeTries covers a task someone writes on while its merge arrives.
const moveAfterMergeTries = 3

type afterMerge struct {
	target string
	// steps are those where a merged task holds nobody.
	steps []string
	// past: the task already is where merges lead, or further.
	past bool
}

// notePullRequestRefs keeps the branch a pull request goes into and the one it
// reverts. A machine that does not know of either keeps what another one said.
func notePullRequestRefs(ctx context.Context, q *db.Queries, prID pgtype.UUID, repo, base, body string) error {
	if n := revertedNumber(repo, body); n > 0 {
		if err := q.SetGitHubPullRequestReverts(ctx, db.SetGitHubPullRequestRevertsParams{ID: prID, RevertsNumber: pgtype.Int4{Int32: n, Valid: true}}); err != nil {
			return err
		}
	}
	base = strings.TrimSpace(base)
	if base == "" {
		return nil
	}
	return q.SetGitHubPullRequestBaseRef(ctx, db.SetGitHubPullRequestBaseRefParams{ID: prID, BaseRef: base})
}

// The line a forge writes in the body of a revert it makes. Titles and branch
// names are not read: they are anyone's words.
var revertsLine = regexp.MustCompile(`(?im)^\s*reverts\s+([\w.-]+/[\w.-]+)#([0-9]{1,9})\b`)

// revertedNumber is the pull request of the same repository the body says is
// reverted, or 0.
func revertedNumber(repo, body string) int32 {
	for _, m := range revertsLine.FindAllStringSubmatch(body, -1) {
		if n, err := strconv.ParseInt(m[2], 10, 32); err == nil && strings.EqualFold(m[1], repo) {
			return int32(n)
		}
	}
	return 0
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

// publishes reports whether one of the task's pull requests goes into a branch
// its project publishes from. Promotions along a road are not the task's own.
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
			if repo.takes(pr.RepoOwner, pr.RepoName, pr.BaseRef) && !repo.roads.promotion(pr.HeadRef, pr.BaseRef) {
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
	h.noteMergedSteps(ctx, issue, d)
	h.moveForMerge(ctx, issue, d.Target, d)
}

func (h *Handler) noteMergedSteps(ctx context.Context, issue db.Issue, d prAutoCompleteDecision) {
	if err := h.Queries.SetIssueMergedSteps(ctx, db.SetIssueMergedStepsParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, Steps: d.MergedSteps,
	}); err != nil {
		slog.Warn("after merge: the tasks behind it keep waiting", "err", err, "issue_id", uuidToString(issue.ID))
	}
}

// moveForMerge moves a merged task to target and reports whether it did.
func (h *Handler) moveForMerge(ctx context.Context, issue db.Issue, target string, d prAutoCompleteDecision) bool {
	from := issue.Status
	why := map[string]any{"pull_requests": prNumberList(d.PRs)}
	for range moveAfterMergeTries {
		_, moved, err := h.moveByWorkflowBecause(ctx, issue, target, "pr_automation", why)
		if err != nil {
			slog.Warn("after merge: move failed", "err", err, "issue_id", uuidToString(issue.ID))
			return false
		}
		if moved {
			return true
		}
		if issue, err = h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID}); err != nil || issue.Status != from {
			// Someone changed the status since the decision; their write wins.
			return false
		}
	}
	slog.Warn("after merge: the task kept changing, it was not moved", "issue_id", uuidToString(issue.ID))
	return false
}

// releaseRepository is a repository with the branch its project publishes from,
// or the roads of its versions.
type releaseRepository struct {
	workspaceID  pgtype.UUID
	projectID    pgtype.UUID
	resourceID   pgtype.UUID
	repo, branch string
	since        pgtype.Timestamptz
	// roads, when named, take the place of the release branch.
	roads      releaseRoads
	roadsSince pgtype.Timestamptz
}

func (r releaseRepository) is(owner, name string) bool {
	return strings.EqualFold(r.repo, owner+"/"+name)
}

// takes reports whether a merge into base publishes the repository.
func (r releaseRepository) takes(owner, name, base string) bool {
	if base == "" || !r.is(owner, name) {
		return false
	}
	if len(r.roads) > 0 {
		return r.roads.publishing(base)
	}
	return base == r.branch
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
			out = append(out, releaseRepository{
				workspaceID: workspaceID, projectID: row.ProjectID, resourceID: row.ID, repo: strings.ToLower(repo),
				branch: ref.ReleaseBranch, since: row.ReleaseBranchSince,
				roads: ref.ReleaseRoads, roadsSince: row.ReleaseRoadsSince,
			})
		}
	}
	return out, nil
}

// versionRepositories are the repositories of a project that name roads.
func (h *Handler) versionRepositories(ctx context.Context, workspaceID, projectID pgtype.UUID) ([]releaseRepository, error) {
	all, err := h.releaseRepositories(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(all, func(r releaseRepository) bool { return r.projectID != projectID || len(r.roads) == 0 }), nil
}

// withoutPromotions leaves out the pull requests that carry one branch of a road
// further: they name the tasks they take, and move none of them.
func (h *Handler) withoutPromotions(ctx context.Context, issue db.Issue, prs []db.ListIssueLinkedPullRequestStatesRow) ([]db.ListIssueLinkedPullRequestStatesRow, error) {
	if !issue.ProjectID.Valid || len(prs) == 0 {
		return prs, nil
	}
	repos, err := h.versionRepositories(ctx, issue.WorkspaceID, issue.ProjectID)
	if err != nil || len(repos) == 0 {
		return prs, err
	}
	linked, err := h.Queries.ListIssuePullRequestBases(ctx, issue.ID)
	if err != nil {
		return nil, err
	}
	promotions := map[pgtype.UUID]bool{}
	for _, pr := range linked {
		for _, repo := range repos {
			if repo.is(pr.RepoOwner, pr.RepoName) && repo.roads.promotion(pr.HeadRef, pr.BaseRef) {
				promotions[pr.ID] = true
			}
		}
	}
	return slices.DeleteFunc(prs, func(pr db.ListIssueLinkedPullRequestStatesRow) bool { return promotions[pr.ID] }), nil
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

// noteLateArrival gives an open version the stop it reached when the sync that
// first saw the merge could not write it: a newer sync had taken its place, or
// the write failed. An arrival written already stays as it is.
func (h *Handler) noteLateArrival(ctx context.Context, pr db.GithubPullRequest, by pgtype.UUID) {
	if err := h.catchUpArrival(ctx, pr, by); err != nil {
		slog.Warn("release: late arrival not written", "err", err, "pull_request_id", uuidToString(pr.ID))
	}
}

func (h *Handler) catchUpArrival(ctx context.Context, pr db.GithubPullRequest, by pgtype.UUID) error {
	repos, err := h.releaseRepositories(ctx, pr.WorkspaceID)
	if err != nil || len(repos) == 0 {
		return err
	}
	if pr, err = h.Queries.GetGitHubPullRequestByID(ctx, pr.ID); err != nil {
		return err
	}
	for _, repo := range repos {
		if !repo.is(pr.RepoOwner, pr.RepoName) || !repo.roads.promotion(pr.Branch.String, pr.BaseRef.String) {
			continue
		}
		version, err := h.Queries.GetOpenProjectVersion(ctx, db.GetOpenProjectVersionParams{
			WorkspaceID: repo.workspaceID, ProjectID: repo.projectID, Repository: repo.repo,
		})
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		// An older merge belongs to what came before this version.
		if pr.MergedAt.Time.Before(version.CreatedAt.Time) {
			continue
		}
		if err := h.noteArrival(ctx, pr, repo, by); err != nil {
			return err
		}
	}
	return nil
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
		if len(repo.roads) > 0 && repo.is(pr.RepoOwner, pr.RepoName) {
			if err := h.noteArrival(ctx, pr, repo, by); err != nil {
				return err
			}
		}
	}
	for _, repo := range repos {
		if len(repo.roads) > 0 || !repo.takes(pr.RepoOwner, pr.RepoName, pr.BaseRef.String) {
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
		// Kept on a person's step, it still carries the release.
		if waits, err := h.skippedPerson(ctx, issue, step); err != nil || waits != nil {
			return waits != nil, err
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
	def, _, err := issueworkflow.ForProject(ctx, h.Queries, pr.WorkspaceID, project.ID)
	if err != nil || def == nil {
		return err
	}
	waits, err := h.skippedPersonOfNew(ctx, *def, project, person, "", step)
	if err != nil {
		return err
	}
	if waits != nil {
		step = waits.Step
	}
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
	issue, _, err := h.moveByWorkflow(ctx, created.Issue, step, "release")
	if err == nil && waits != nil {
		h.noteKeptForPerson(ctx, issue, waits, arrivalNumber(pr))
	}
	return err
}

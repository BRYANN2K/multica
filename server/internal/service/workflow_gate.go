package service

import (
	"context"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// What the checks of a task's pull requests say to a gated step.
const (
	GatePending = "pending"
	GatePassed  = "passed"
	GateFailed  = "failed"
)

// GatePullRequest is an open pull request of a task and the checks of its
// current head.
type GatePullRequest struct {
	// Label is owner/repo#number.
	Label   string
	URL     string
	HeadSHA string
	Result  string
	// FailedNames names the failing checks.
	FailedNames []string
}

// GateQuerier is what reading a task's pull request checks needs.
type GateQuerier interface {
	ListPullRequestsByIssue(ctx context.Context, issueID pgtype.UUID) ([]db.ListPullRequestsByIssueRow, error)
	ListVCSPullRequestsByIssue(ctx context.Context, issueID pgtype.UUID) ([]db.ListVCSPullRequestsByIssueRow, error)
	ListVCSFailedContexts(ctx context.Context, arg db.ListVCSFailedContextsParams) ([]string, error)
}

// ListGatePullRequests reads the task's open and draft pull requests from what
// the server already received about them.
func ListGatePullRequests(ctx context.Context, q GateQuerier, issue db.Issue) ([]GatePullRequest, error) {
	out := []GatePullRequest{}
	github, err := q.ListPullRequestsByIssue(ctx, issue.ID)
	if err != nil {
		return nil, err
	}
	for _, pr := range github {
		if pr.WorkspaceID != issue.WorkspaceID || !openPullRequest(pr.State) {
			continue
		}
		out = append(out, githubGatePullRequest(pr))
	}
	vcs, err := q.ListVCSPullRequestsByIssue(ctx, issue.ID)
	if err != nil {
		return nil, err
	}
	for _, pr := range vcs {
		if pr.WorkspaceID != issue.WorkspaceID || !openPullRequest(pr.State) {
			continue
		}
		g := GatePullRequest{
			Label: fmt.Sprintf("%s/%s#%d", pr.RepoOwner, pr.RepoName, pr.PrNumber),
			URL:   pr.HtmlUrl, HeadSHA: pr.HeadSha,
			Result: checkResult(pr.ChecksTotal, pr.ChecksFailed, pr.ChecksPending),
		}
		if g.Result == GateFailed {
			if g.FailedNames, err = q.ListVCSFailedContexts(ctx, db.ListVCSFailedContextsParams{ConnectionID: pr.ConnectionID, Sha: pr.HeadSha}); err != nil {
				return nil, err
			}
		}
		out = append(out, g)
	}
	return out, nil
}

func openPullRequest(state string) bool { return state == "open" || state == "draft" }

func githubGatePullRequest(pr db.ListPullRequestsByIssueRow) GatePullRequest {
	g := GatePullRequest{
		Label: fmt.Sprintf("%s/%s#%d", pr.RepoOwner, pr.RepoName, pr.PrNumber),
		URL:   pr.HtmlUrl, HeadSHA: pr.HeadSha, FailedNames: pr.FailedCheckNames,
		Result: GatePending,
	}
	// A snapshot of an older head says nothing about the current one.
	if pr.SnapshotHeadSha == "" || pr.SnapshotHeadSha != pr.HeadSha {
		return g
	}
	failed, running, total := pr.ChecksFailed, pr.ChecksRunning, pr.ChecksTotal
	switch strings.ToLower(pr.ChecksRollupState.String) {
	case "pending", "expected":
		running++
	case "failure", "error":
		if failed == 0 {
			failed, total = 1, total+1
		}
	}
	g.Result = checkResult(total, failed, running)
	return g
}

// checkResult waits for every check: a failure while others run is not final,
// and no check at all is not a pass.
func checkResult(total, failed, running int64) string {
	switch {
	case running > 0 || total == 0:
		return GatePending
	case failed > 0:
		return GateFailed
	}
	return GatePassed
}

// GateResult is what the gate acts on: failed when a pull request failed and
// nothing still runs, passed when every one passed.
func GateResult(prs []GatePullRequest) string {
	result := GatePending
	for i, pr := range prs {
		switch {
		case pr.Result == GatePending:
			return GatePending
		case pr.Result == GateFailed:
			result = GateFailed
		case i == 0:
			result = GatePassed
		}
	}
	return result
}

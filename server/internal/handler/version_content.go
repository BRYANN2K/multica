package handler

import (
	"context"
	"encoding/json"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// What a version takes: the pull requests merged into the first branch of its
// road since the last version reached the road's end, and the tasks they are
// linked to.

// VersionPull is a merged pull request of a version.
type VersionPull struct {
	Number   int32  `json:"number"`
	Title    string `json:"title"`
	URL      string `json:"url"`
	MergedAt string `json:"merged_at"`
}

// versionContent is the content of a version as stored.
type versionContent struct {
	// Tasks are the project's tasks the pull requests are linked to.
	Tasks []versionContentTask `json:"tasks"`
	// PullRequests came along; Reverted were undone before they left.
	PullRequests []VersionPull `json:"pull_requests"`
	Reverted     []VersionPull `json:"reverted"`
	// Since and Until bound the merges counted. Until is null while nothing
	// has left the first branch.
	Since *string `json:"since"`
	Until *string `json:"until"`
}

type versionContentTask struct {
	IssueID      pgtype.UUID `json:"issue_id"`
	PullRequests []int32     `json:"pull_requests"`
}

func (c versionContent) empty() bool { return len(c.PullRequests) == 0 }

func decodeVersionContent(raw []byte) versionContent {
	out := versionContent{}
	_ = json.Unmarshal(raw, &out)
	if out.Tasks == nil {
		out.Tasks = []versionContentTask{}
	}
	if out.PullRequests == nil {
		out.PullRequests = []VersionPull{}
	}
	if out.Reverted == nil {
		out.Reverted = []VersionPull{}
	}
	return out
}

func encodeVersionContent(content versionContent) ([]byte, error) {
	return json.Marshal(content)
}

func decodeRoad(raw []byte) ReleaseRoad {
	var road ReleaseRoad
	_ = json.Unmarshal(raw, &road)
	return road
}

// repositoryOwnerName splits owner/name.
func repositoryOwnerName(repo string) (string, string) {
	owner, name, _ := strings.Cut(strings.ToLower(repo), "/")
	return owner, name
}

// shippedUntil is the time up to which merges into the first branch have
// already reached destination, leaving version exclude out. While no recorded
// arrival stands there, it is the last promotion into it from before the roads
// were named.
func shippedUntil(ctx context.Context, q *db.Queries, repo releaseRepository, arrivals []db.VersionArrival, destination string, exclude pgtype.UUID) (pgtype.Timestamptz, error) {
	var until pgtype.Timestamptz
	for _, a := range arrivals {
		if a.Branch == destination && !a.RevertedByNumber.Valid && !(exclude.Valid && a.VersionID == exclude) {
			until = latest(until, a.ContentUntil)
		}
	}
	if until.Valid {
		return until, nil
	}
	owner, name := repositoryOwnerName(repo.repo)
	pulls, err := q.ListMergedPullRequestsOfRepository(ctx, db.ListMergedPullRequestsOfRepositoryParams{
		WorkspaceID: repo.workspaceID, RepoOwner: owner, RepoName: name, BaseBranches: []string{destination},
	})
	if err != nil {
		return until, err
	}
	for _, pr := range pulls {
		if repo.roads.promotion(pr.HeadBranch, destination) && pr.MergedAt.Time.Before(repo.roadsSince.Time) {
			until = pr.MergedAt
		}
	}
	return until, nil
}

// computeContent reads what the road takes with merges after since and up to
// until, both optional.
func computeContent(ctx context.Context, q *db.Queries, repo releaseRepository, road ReleaseRoad, since, until pgtype.Timestamptz) (versionContent, error) {
	out := decodeVersionContent(nil)
	if since.Valid {
		s := timestampToString(since)
		out.Since = &s
	}
	if until.Valid {
		s := timestampToString(until)
		out.Until = &s
	}
	owner, name := repositoryOwnerName(repo.repo)
	merged, err := q.ListMergedPullRequestsOfRepository(ctx, db.ListMergedPullRequestsOfRepositoryParams{
		WorkspaceID: repo.workspaceID, RepoOwner: owner, RepoName: name, BaseBranches: []string{road.first()}, Since: since,
	})
	if err != nil {
		return out, err
	}
	// A merge that brings another branch of a road back carries no work of its
	// own.
	merged = slices.DeleteFunc(merged, func(pr db.ListMergedPullRequestsOfRepositoryRow) bool {
		return repo.roads.onRoad(pr.HeadBranch) || (until.Valid && pr.MergedAt.Time.After(until.Time))
	})
	window := map[int32]bool{}
	for _, pr := range merged {
		window[pr.PrNumber] = true
	}
	// Latest first, so that a revert of a revert gives the change back. A
	// change and its undoing both in the window leave nothing to release; the
	// undoing of something already released is a change like another.
	undone := map[int32]bool{}
	var taken, reverted []db.ListMergedPullRequestsOfRepositoryRow
	for _, pr := range slices.Backward(merged) {
		reverts := pr.RevertsNumber.Valid && window[pr.RevertsNumber.Int32]
		switch {
		case undone[pr.PrNumber]:
			if !pr.RevertsNumber.Valid {
				reverted = append(reverted, pr)
			}
		case reverts:
			undone[pr.RevertsNumber.Int32] = true
		default:
			taken = append(taken, pr)
		}
	}
	slices.Reverse(taken)
	slices.Reverse(reverted)
	pullOf := func(pr db.ListMergedPullRequestsOfRepositoryRow) VersionPull {
		return VersionPull{Number: pr.PrNumber, Title: pr.Title, URL: pr.HtmlUrl, MergedAt: timestampToString(pr.MergedAt)}
	}
	ids := make([]pgtype.UUID, len(taken))
	numbers := map[pgtype.UUID]int32{}
	for i, pr := range taken {
		out.PullRequests = append(out.PullRequests, pullOf(pr))
		ids[i], numbers[pr.ID] = pr.ID, pr.PrNumber
	}
	for _, pr := range reverted {
		out.Reverted = append(out.Reverted, pullOf(pr))
	}
	if len(ids) == 0 {
		return out, nil
	}
	links, err := q.ListPullRequestTasks(ctx, db.ListPullRequestTasksParams{
		PullRequestIds: ids, WorkspaceID: repo.workspaceID, ProjectID: repo.projectID,
	})
	if err != nil {
		return out, err
	}
	at := map[pgtype.UUID]int{}
	for _, link := range links {
		i, ok := at[link.ID]
		if !ok {
			i = len(out.Tasks)
			at[link.ID] = i
			out.Tasks = append(out.Tasks, versionContentTask{IssueID: link.ID})
		}
		out.Tasks[i].PullRequests = append(out.Tasks[i].PullRequests, numbers[link.PullRequestID])
	}
	for i := range out.Tasks {
		slices.Sort(out.Tasks[i].PullRequests)
	}
	return out, nil
}

func latest(times ...pgtype.Timestamptz) pgtype.Timestamptz {
	var out pgtype.Timestamptz
	for _, t := range times {
		if t.Valid && (!out.Valid || t.Time.After(out.Time)) {
			out = t
		}
	}
	return out
}

// linkVersionTasks replaces the links that say which tasks the version takes.
func (h *Handler) linkVersionTasks(ctx context.Context, q *db.Queries, project db.Project, versionTask db.Issue, content versionContent, actorType string, actorID pgtype.UUID) error {
	if err := q.DeleteIssueHandoffsOfVersion(ctx, db.DeleteIssueHandoffsOfVersionParams{WorkspaceID: project.WorkspaceID, IssueID: versionTask.ID}); err != nil {
		return err
	}
	if len(content.Tasks) == 0 {
		return nil
	}
	studios, err := readProjectStudios(ctx, q, project)
	if err != nil {
		return err
	}
	ids := make([]pgtype.UUID, len(content.Tasks))
	for i, task := range content.Tasks {
		ids[i] = task.IssueID
	}
	rows, err := q.ListHandoffIssues(ctx, db.ListHandoffIssuesParams{WorkspaceID: project.WorkspaceID, IssueIds: ids})
	if err != nil {
		return err
	}
	to := encodeStudio(studios.of(effectiveWorkflow(versionTask, project)))
	for _, row := range rows {
		if _, err := q.CreateIssueHandoff(ctx, db.CreateIssueHandoffParams{
			WorkspaceID: project.WorkspaceID, Kind: linkVersion, SourceIssueID: row.ID, TargetIssueID: versionTask.ID,
			FromStudio: encodeStudio(studios.of(row.WorkflowID)), ToStudio: to, FromStatusKey: row.Status,
			ActorType: actorType, ActorID: actorID,
		}); err != nil {
			return err
		}
	}
	return nil
}

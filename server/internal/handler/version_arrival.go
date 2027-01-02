package handler

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// Arrivals: what a merge into a branch of a road does.
//
//   - A promotion (from a branch earlier on the road) is the open version's
//     arrival: it is written once, moves the version's task forward to the
//     branch's step, and releases the version at the road's last branch. With
//     no open version, the promotion makes one, so nothing goes online unseen.
//   - A change that goes straight to a branch (a hotfix) is written down with
//     what it skipped. Into a publishing branch with no task following it, it
//     gets a version of its own. Reverting an arrival gives its content back
//     to the next version.
//   - A merge into the first branch refreshes an open version that has not
//     left it yet, and, seen late, the versions that took it along.
//
// A merge seen again writes nothing, and one seen late moves nothing back.

type arrival struct {
	project db.Project
	repo    releaseRepository
	pr      db.GithubPullRequest
	// by is the member whose machine saw the merge, when one did.
	by pgtype.UUID
}

func (a arrival) head() string { return a.pr.Branch.String }
func (a arrival) base() string { return a.pr.BaseRef.String }

func (h *Handler) noteArrival(ctx context.Context, pr db.GithubPullRequest, repo releaseRepository, by pgtype.UUID) error {
	base := pr.BaseRef.String
	if pr.State != "merged" || !pr.MergedAt.Valid || base == "" || pr.MergedAt.Time.Before(repo.roadsSince.Time) {
		return nil
	}
	project, err := h.Queries.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: repo.projectID, WorkspaceID: repo.workspaceID})
	if err != nil {
		return err
	}
	a := arrival{project: project, repo: repo, pr: pr, by: by}
	if !repo.roads.target(base) {
		if repo.roads.onRoad(base) && !repo.roads.onRoad(a.head()) {
			return h.refreshVersions(ctx, a)
		}
		return nil
	}
	for attempt := 1; ; attempt++ {
		err := h.arrive(ctx, a)
		if (errors.Is(err, errAlreadyLinked) || errors.Is(err, errIssueChanged)) && attempt < handoffWriteRetries {
			continue
		}
		return err
	}
}

func (a arrival) arrivals(ctx context.Context, q *db.Queries) ([]db.VersionArrival, bool, error) {
	rows, err := q.ListVersionArrivals(ctx, db.ListVersionArrivalsParams{WorkspaceID: a.project.WorkspaceID, ProjectID: a.project.ID, Repository: a.repo.repo})
	seen := slices.ContainsFunc(rows, func(row db.VersionArrival) bool { return row.PullRequestID == a.pr.ID })
	return rows, seen, err
}

func (a arrival) openVersion(ctx context.Context, q *db.Queries) (db.ProjectVersion, bool, error) {
	version, err := q.GetOpenProjectVersion(ctx, db.GetOpenProjectVersionParams{
		WorkspaceID: a.project.WorkspaceID, ProjectID: a.project.ID, Repository: a.repo.repo,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return db.ProjectVersion{}, false, nil
	}
	return version, err == nil, err
}

func (h *Handler) arrive(ctx context.Context, a arrival) error {
	arrivals, seen, err := a.arrivals(ctx, h.Queries)
	if err != nil || seen {
		return err
	}
	open, hasOpen, err := a.openVersion(ctx, h.Queries)
	if err != nil {
		return err
	}
	roads := a.repo.roads
	if !roads.promotion(a.head(), a.base()) {
		return h.arriveDirectly(ctx, a, arrivals)
	}
	if past, ok, err := h.versionPast(ctx, a, arrivals); err != nil || ok {
		if err != nil {
			return err
		}
		return h.writeStrayArrival(ctx, a, decodeRoad(past.Road), past.ID, 0)
	}
	if hasOpen {
		road := decodeRoad(open.Road)
		if road.index(a.base()) <= 0 {
			return h.writeStrayArrival(ctx, a, roadFor(roads, a.head(), a.base()), pgtype.UUID{}, 0)
		}
		return h.arriveOnVersion(ctx, a, open, road)
	}
	road := roadFor(roads, a.head(), a.base())
	// A later arrival on this branch is recorded already: this one is history.
	if slices.ContainsFunc(arrivals, func(row db.VersionArrival) bool {
		return row.Branch == a.base() && !row.MergedAt.Time.Before(a.pr.MergedAt.Time)
	}) {
		return h.writeStrayArrival(ctx, a, road, pgtype.UUID{}, 0)
	}
	return h.openArrivedVersion(ctx, a, road, arrivals, false)
}

// versionPast is the version this promotion was part of when it is heard of
// after that version arrived further down its road.
func (h *Handler) versionPast(ctx context.Context, a arrival, arrivals []db.VersionArrival) (db.ProjectVersion, bool, error) {
	var none db.ProjectVersion
	if !slices.ContainsFunc(arrivals, func(row db.VersionArrival) bool {
		return row.VersionID.Valid && !row.MergedAt.Time.Before(a.pr.MergedAt.Time)
	}) {
		return none, false, nil
	}
	versions, err := h.Queries.ListProjectVersions(ctx, db.ListProjectVersionsParams{
		WorkspaceID: a.project.WorkspaceID, ProjectID: a.project.ID, MaxRows: maxListedVersions,
	})
	if err != nil {
		return none, false, err
	}
	// Newest first: the oldest merge after this one names its version.
	for _, row := range slices.Backward(arrivals) {
		if row.MergedAt.Time.Before(a.pr.MergedAt.Time) {
			continue
		}
		at := slices.IndexFunc(versions, func(v db.ProjectVersion) bool {
			road := decodeRoad(v.Road)
			return v.ID == row.VersionID && v.Origin != versionHotfix && road.index(a.base()) > 0 && road.index(row.Branch) > road.index(a.base())
		})
		if at >= 0 {
			return versions[at], true, nil
		}
	}
	return none, false, nil
}

// roadFor picks the road an unprepared arrival is on: one that leads from head
// to base, the advised one first.
func roadFor(roads releaseRoads, head, base string) ReleaseRoad {
	leads := func(r ReleaseRoad) bool {
		from, to := r.index(head), r.index(base)
		return from >= 0 && from < to
	}
	reaches := func(r ReleaseRoad) bool { return r.index(base) > 0 }
	for _, fits := range []func(ReleaseRoad) bool{leads, reaches} {
		if road, ok := roads.advised(); ok && fits(road) {
			return road
		}
		if at := slices.IndexFunc(roads, fits); at >= 0 {
			return roads[at]
		}
	}
	return roads[0]
}

// skippedBranches are the branches of the road this arrival jumped over that
// could not be skipped.
func skippedBranches(road ReleaseRoad, head, base string, arrived []db.VersionArrival) []string {
	out := []string{}
	for i := max(road.index(head), 0) + 1; i < road.index(base); i++ {
		branch := road.Branches[i]
		if !branch.Optional && !slices.ContainsFunc(arrived, func(row db.VersionArrival) bool { return row.Branch == branch.Branch }) {
			out = append(out, branch.Branch)
		}
	}
	return out
}

// contentUntil is the time up to which the first branch's merges came along
// with this promotion.
func (a arrival) contentUntil(ctx context.Context, q *db.Queries, road ReleaseRoad, arrivals []db.VersionArrival) (pgtype.Timestamptz, error) {
	if !a.repo.roads.promotion(a.head(), a.base()) {
		return pgtype.Timestamptz{}, nil
	}
	if a.head() != road.first() {
		// A promotion from further along carries what had reached that branch.
		until, err := shippedUntil(ctx, q, a.repo, arrivals, a.head(), pgtype.UUID{})
		if err != nil || until.Valid {
			return until, err
		}
	}
	return a.pr.MergedAt, nil
}

// insert writes the arrival, errAlreadyLinked when another report of the merge
// got there first.
func (a arrival) insert(ctx context.Context, q *db.Queries, versionID pgtype.UUID, until pgtype.Timestamptz, skipped []string) error {
	n, err := q.CreateVersionArrival(ctx, db.CreateVersionArrivalParams{
		WorkspaceID: a.project.WorkspaceID, ProjectID: a.project.ID, VersionID: versionID, Repository: a.repo.repo,
		Branch: a.base(), PullRequestID: a.pr.ID, PrNumber: a.pr.PrNumber, MergedAt: a.pr.MergedAt,
		ContentUntil: until, SkippedBranches: skipped,
	})
	if err == nil && n == 0 {
		return errAlreadyLinked
	}
	return err
}

// writeStrayArrival records an arrival that moves nothing: no version takes it,
// or version is already past it. reverts, when set, is the arrival on the same
// branch it undoes.
func (h *Handler) writeStrayArrival(ctx context.Context, a arrival, road ReleaseRoad, version pgtype.UUID, reverts int32) error {
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if err := lockVersions(ctx, qtx, a.project, a.repo.repo); err != nil {
		return err
	}
	arrivals, seen, err := a.arrivals(ctx, qtx)
	if err != nil || seen {
		return err
	}
	until, err := a.contentUntil(ctx, qtx, road, arrivals)
	if err != nil {
		return err
	}
	if reverts > 0 {
		if _, err := qtx.MarkVersionArrivalReverted(ctx, db.MarkVersionArrivalRevertedParams{
			WorkspaceID: a.project.WorkspaceID, ProjectID: a.project.ID, Repository: a.repo.repo,
			Branch: a.base(), PrNumber: reverts, RevertedByNumber: pgtype.Int4{Int32: a.pr.PrNumber, Valid: true},
		}); err != nil {
			return err
		}
	}
	if err := a.insert(ctx, qtx, version, until, skippedBranches(road, a.head(), a.base(), nil)); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	h.publishVersionsChanged(a.project.WorkspaceID, a.project.ID, "system", "")
	return nil
}

// arriveDirectly handles a change that went straight to a branch of a road.
func (h *Handler) arriveDirectly(ctx context.Context, a arrival, arrivals []db.VersionArrival) error {
	road := roadFor(a.repo.roads, a.head(), a.base())
	if n := a.pr.RevertsNumber; n.Valid && slices.ContainsFunc(arrivals, func(row db.VersionArrival) bool {
		return row.Branch == a.base() && row.PrNumber == n.Int32
	}) {
		return h.writeStrayArrival(ctx, a, road, pgtype.UUID{}, n.Int32)
	}
	if !a.repo.roads.publishing(a.base()) {
		return h.writeStrayArrival(ctx, a, road, pgtype.UUID{}, 0)
	}
	followed, err := h.followedByATask(ctx, a)
	if err != nil || followed {
		if err != nil {
			return err
		}
		return h.writeStrayArrival(ctx, a, road, pgtype.UUID{}, 0)
	}
	return h.openArrivedVersion(ctx, a, road, arrivals, true)
}

// followedByATask reports whether a task of the project already stands for a
// change that went straight online: one its merge put on the published step,
// or one someone follows by hand.
func (h *Handler) followedByATask(ctx context.Context, a arrival) (bool, error) {
	ids, err := h.Queries.ListIssueIDsForPullRequest(ctx, a.pr.ID)
	if err != nil {
		return false, err
	}
	for _, id := range ids {
		issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: id, WorkspaceID: a.project.WorkspaceID})
		if errors.Is(err, pgx.ErrNoRows) || (err == nil && issue.ProjectID != a.project.ID) {
			continue
		}
		if err != nil {
			return false, err
		}
		def, _, err := issueworkflow.ForIssue(ctx, h.Queries, issue.WorkspaceID, issue.ProjectID, issue.WorkflowID)
		if err != nil {
			return false, err
		}
		if def != nil && def.ReleasedStatusKey == issue.Status {
			return true, nil
		}
		if issuestatus.IsTerminal(ctx, h.Queries, issue.WorkspaceID, issue.Status) {
			continue
		}
		if def != nil {
			// Kept on a person's step, it still carries the release.
			if waits, err := h.skippedPerson(ctx, issue, def.ReleasedStatusKey); err != nil || waits != nil {
				return waits != nil, err
			}
		}
		byHand, err := h.Queries.GetIssuePRAutoCompleteDisabled(ctx, issue.ID)
		if err != nil || byHand {
			return byHand, err
		}
	}
	return false, nil
}

// forwardStep is the step the arrival moves the version's task to, or "" to
// leave it: an arrival never sends a task back.
func (h *Handler) forwardStep(ctx context.Context, issue db.Issue, road ReleaseRoad, branch string) (string, error) {
	at := road.index(branch)
	if at < 0 || road.Branches[at].Step == "" || issuestatus.IsTerminal(ctx, h.Queries, issue.WorkspaceID, issue.Status) {
		return "", nil
	}
	def, _, err := issueworkflow.ForIssue(ctx, h.Queries, issue.WorkspaceID, issue.ProjectID, issue.WorkflowID)
	if err != nil || def == nil || !def.Has(road.Branches[at].Step) {
		return "", err
	}
	target := def.RedirectSkipped(issue.LaneKey.String, issue.Status, road.Branches[at].Step)
	order := def.Order()
	if current, listed := order[issue.Status]; listed && order[target] <= current {
		return "", nil
	}
	return target, nil
}

// arriveOnVersion writes an arrival of the open version and moves its task.
func (h *Handler) arriveOnVersion(ctx context.Context, a arrival, version db.ProjectVersion, road ReleaseRoad) error {
	ws := a.project.WorkspaceID
	issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: version.IssueID, WorkspaceID: ws})
	if err != nil {
		return err
	}
	at := road.index(a.base())
	own, err := h.Queries.ListVersionArrivalsOfVersion(ctx, version.ID)
	if err != nil {
		return err
	}
	// Seen late: a later merge or a later branch was recorded already.
	late := slices.ContainsFunc(own, func(row db.VersionArrival) bool {
		return road.index(row.Branch) > at || row.MergedAt.Time.After(a.pr.MergedAt.Time)
	})
	var move *workflowMove
	var waits *issueworkflow.WaitsForPersonError
	if !late {
		target, err := h.forwardStep(ctx, issue, road, a.base())
		if err != nil {
			return err
		}
		if target != "" {
			if waits, err = h.skippedPerson(ctx, issue, target); err != nil {
				return err
			}
			if waits != nil {
				target = waits.Step
			}
		}
		if target != "" && target != issue.Status {
			if move, err = h.planWorkflowMove(ctx, issue, target); err != nil {
				return err
			}
		}
	}

	tx, err := h.beginWakeupWrite(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if err := lockVersions(ctx, qtx, a.project, a.repo.repo); err != nil {
		return err
	}
	arrivals, seen, err := a.arrivals(ctx, qtx)
	if err != nil || seen {
		return err
	}
	if current, ok, err := a.openVersion(ctx, qtx); err != nil || !ok || current.ID != version.ID {
		return cmpErr(err, errAlreadyLinked)
	}
	until, err := a.contentUntil(ctx, qtx, road, arrivals)
	if err != nil {
		return err
	}
	mine := slices.DeleteFunc(slices.Clone(arrivals), func(row db.VersionArrival) bool { return row.VersionID != version.ID })
	taken := until
	for _, row := range mine {
		taken = latest(taken, row.ContentUntil)
	}
	since, err := shippedUntil(ctx, qtx, a.repo, arrivals, road.last(), version.ID)
	if err != nil {
		return err
	}
	content, err := computeContent(ctx, qtx, a.repo, road, since, taken)
	if err != nil {
		return err
	}
	if err := a.insert(ctx, qtx, version.ID, until, skippedBranches(road, a.head(), a.base(), mine)); err != nil {
		return err
	}
	released := version.ReleasedAt
	if at == len(road.Branches)-1 {
		released = a.pr.MergedAt
	}
	if err := h.updateVersion(ctx, qtx, a.project, version, issue, content, released); err != nil {
		return err
	}
	if err := a.showOn(ctx, qtx, issue, version.CreatedByID); err != nil {
		return err
	}
	var moved db.Issue
	var cancelled []db.AgentTaskQueue
	if move != nil {
		moved, cancelled, err = writeWorkflowMove(ctx, qtx, *move)
		if errors.Is(err, pgx.ErrNoRows) {
			return errIssueChanged
		}
		if err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if move != nil {
		h.publishWorkflowMove(ctx, *move, moved, cancelled, "version_arrival", map[string]any{"pull_requests": arrivalNumber(a.pr)})
		issue = moved
	}
	if waits != nil {
		h.noteKeptForPerson(ctx, issue, waits, arrivalNumber(a.pr))
	}
	h.publishVersionsChanged(ws, a.project.ID, "system", "")
	h.publishHandoffsChanged(ws, linkActor{Type: "system"}, version.IssueID)
	return nil
}

func arrivalNumber(pr db.GithubPullRequest) string {
	return prNumberList([]db.ListIssueLinkedPullRequestStatesRow{{PrNumber: pr.PrNumber}})
}

// showOn links the promotion to the version's task, where it can be read.
func (a arrival) showOn(ctx context.Context, q *db.Queries, issue db.Issue, by pgtype.UUID) error {
	_, err := q.LinkIssueToPullRequestManually(ctx, db.LinkIssueToPullRequestManuallyParams{
		IssueID: issue.ID, PullRequestID: a.pr.ID, LinkedByID: by,
	})
	return err
}

func (h *Handler) updateVersion(ctx context.Context, q *db.Queries, project db.Project, version db.ProjectVersion, issue db.Issue, content versionContent, released pgtype.Timestamptz) error {
	raw, err := encodeVersionContent(content)
	if err != nil {
		return err
	}
	if _, err := q.UpdateProjectVersion(ctx, db.UpdateProjectVersionParams{
		ID: version.ID, WorkspaceID: version.WorkspaceID, Content: raw, ReleasedAt: released,
	}); err != nil {
		return err
	}
	return h.linkVersionTasks(ctx, q, project, issue, content, version.CreatedByType, version.CreatedByID)
}

// refreshVersions takes a merge into the first branch into the versions it
// belongs to: the open one that has not left yet, and, when the merge is seen
// late, those that left after it.
func (h *Handler) refreshVersions(ctx context.Context, a arrival) error {
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if err := lockVersions(ctx, qtx, a.project, a.repo.repo); err != nil {
		return err
	}
	open, hasOpen, err := a.openVersion(ctx, qtx)
	if err != nil {
		return err
	}
	versions, err := qtx.ListProjectVersions(ctx, db.ListProjectVersionsParams{
		WorkspaceID: a.project.WorkspaceID, ProjectID: a.project.ID, MaxRows: maxListedVersions,
	})
	if err != nil {
		return err
	}
	changed := false
	for _, version := range versions {
		road := decodeRoad(version.Road)
		if version.Repository != a.repo.repo || version.Origin == versionHotfix || len(road.Branches) == 0 || road.first() != a.base() {
			continue
		}
		stored := decodeVersionContent(version.Content)
		since, until := parseContentTime(stored.Since), parseContentTime(stored.Until)
		staysOpen := hasOpen && version.ID == open.ID && !until.Valid
		cameAlong := until.Valid && !a.pr.MergedAt.Time.After(until.Time)
		if (!staysOpen && !cameAlong) || (since.Valid && !a.pr.MergedAt.Time.After(since.Time)) {
			continue
		}
		issue, err := qtx.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: version.IssueID, WorkspaceID: a.project.WorkspaceID})
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		}
		if err != nil {
			return err
		}
		content, err := computeContent(ctx, qtx, a.repo, road, since, until)
		if err != nil {
			return err
		}
		if err := h.updateVersion(ctx, qtx, a.project, version, issue, content, version.ReleasedAt); err != nil {
			return err
		}
		changed = true
	}
	if !changed {
		return nil
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	h.publishVersionsChanged(a.project.WorkspaceID, a.project.ID, "system", "")
	return nil
}

// parseContentTime reads a bound a version's content was stored with.
func parseContentTime(at *string) pgtype.Timestamptz {
	if at == nil {
		return pgtype.Timestamptz{}
	}
	t, err := time.Parse(time.RFC3339Nano, *at)
	return pgtype.Timestamptz{Time: t, Valid: err == nil}
}

// openArrivedVersion makes the version of a merge nobody prepared one for: on
// the card the release line made for that hop when there is one, else on a new
// task. direct is a change that did not come along the road.
func (h *Handler) openArrivedVersion(ctx context.Context, a arrival, road ReleaseRoad, arrivals []db.VersionArrival, direct bool) error {
	ws := a.project.WorkspaceID
	person := h.workflowPerson(ctx, db.Issue{WorkspaceID: ws, CreatorType: "member", CreatorID: a.by}, a.project)
	if !person.Valid {
		return errors.New("no member to create the version for")
	}
	until, err := a.contentUntil(ctx, h.Queries, road, arrivals)
	if err != nil {
		return err
	}
	content, err := h.arrivedContent(ctx, a, road, arrivals, until, direct)
	if err != nil {
		return err
	}
	write := versionWrite{project: a.project, repo: a.repo, road: road, origin: versionArrived, content: content, actorType: "member", actorID: person}
	if direct {
		write.origin = versionHotfix
	}
	if road.index(a.base()) == len(road.Branches)-1 {
		write.releasedAt = a.pr.MergedAt
	}
	record := func(ctx context.Context, qtx *db.Queries, issue db.Issue) (db.ProjectVersion, error) {
		var none db.ProjectVersion
		if err := lockVersions(ctx, qtx, a.project, a.repo.repo); err != nil {
			return none, err
		}
		if _, seen, err := a.arrivals(ctx, qtx); err != nil || seen {
			return none, cmpErr(err, errAlreadyLinked)
		}
		if !direct {
			if _, ok, err := a.openVersion(ctx, qtx); err != nil || ok {
				return none, cmpErr(err, errAlreadyLinked)
			}
		}
		write.issue = issue
		version, err := h.writeVersion(ctx, qtx, write)
		if err != nil {
			return none, err
		}
		if err := a.insert(ctx, qtx, version.ID, until, skippedBranches(road, a.head(), a.base(), arrivals)); err != nil {
			return none, err
		}
		return version, a.showOn(ctx, qtx, issue, person)
	}
	if !direct {
		card, found, err := h.promotionCard(ctx, a.project, a.repo, a.head(), a.base())
		if err != nil {
			return err
		}
		if found {
			write.origin = versionCard
			return h.adoptArrivedCard(ctx, a, road, card, person, record)
		}
	}

	// A studio that left the pipeline must not lose the arrival: the version
	// follows the project's own workflow then.
	studio := a.project.VersionWorkflowID
	if studio.Valid {
		if _, err := issueworkflow.ChosenWorkflow(ctx, h.Queries, ws, a.project.ID, studio); errors.Is(err, issueworkflow.ErrWorkflowNotAllowed) {
			studio = pgtype.UUID{}
		} else if err != nil {
			return err
		}
	}
	def, _, err := issueworkflow.ForIssue(ctx, h.Queries, ws, a.project.ID, studio)
	if err != nil {
		return err
	}
	if def == nil {
		return errors.New("no workflow for the version")
	}
	step := road.Branches[road.index(a.base())].Step
	lane := ""
	if hasLane(def, road.LaneKey) {
		lane = road.LaneKey
	}
	var waits *issueworkflow.WaitsForPersonError
	if def.Has(step) {
		if waits, err = h.skippedPersonOfNew(ctx, *def, a.project, person, lane, step); err != nil {
			return err
		}
		if waits != nil {
			step = waits.Step
		}
	}
	params := service.IssueCreateParams{
		WorkspaceID: ws, ProjectID: a.project.ID,
		Title: a.pr.Title, Description: pgtype.Text{String: a.pr.HtmlUrl, Valid: true},
		Status: firstStep(*def), Priority: "none",
		CreatorType: "member", CreatorID: person,
		// Two versions often have the same title.
		AllowDuplicate: true, PRAutoCompleteDisabled: true,
	}
	if def.Has(step) {
		params.Status = step
	}
	if studio != a.project.WorkflowID {
		params.WorkflowID = studio
	}
	var issueID pgtype.UUID
	opts := h.newTaskOpts(ctx, ws, linkActor{Type: "member", ID: person})
	opts.InTx = func(ctx context.Context, tx pgx.Tx, qtx *db.Queries, issue *db.Issue) error {
		if err := stampWakeupActor(ctx, tx); err != nil {
			return err
		}
		if err := setNewTaskLane(ctx, qtx, issue, lane); err != nil {
			return err
		}
		issueID = issue.ID
		_, err := record(ctx, qtx, *issue)
		return err
	}
	created, err := h.IssueService.Create(ctx, params, opts)
	if err != nil {
		return err
	}
	h.publishVersionsChanged(ws, a.project.ID, "system", "")
	h.publishHandoffsChanged(ws, linkActor{Type: "system"}, issueID)
	// Entering the step it was created on hands it over and starts its run.
	if created.Issue.Status == step {
		issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issueID, WorkspaceID: ws})
		if err != nil {
			return err
		}
		issue, _, err = h.moveByWorkflow(ctx, issue, step, "version_arrival")
		if err == nil && waits != nil {
			h.noteKeptForPerson(ctx, issue, waits, arrivalNumber(a.pr))
		}
		return err
	}
	return nil
}

// arrivedContent is what the version of an unprepared arrival takes: along the
// road, what came up to the promotion; directly, the change itself.
func (h *Handler) arrivedContent(ctx context.Context, a arrival, road ReleaseRoad, arrivals []db.VersionArrival, until pgtype.Timestamptz, direct bool) (versionContent, error) {
	if !direct {
		since, err := shippedUntil(ctx, h.Queries, a.repo, arrivals, road.last(), pgtype.UUID{})
		if err != nil {
			return versionContent{}, err
		}
		return computeContent(ctx, h.Queries, a.repo, road, since, until)
	}
	content := decodeVersionContent(nil)
	content.PullRequests = []VersionPull{{Number: a.pr.PrNumber, Title: a.pr.Title, URL: a.pr.HtmlUrl, MergedAt: timestampToString(a.pr.MergedAt)}}
	links, err := h.Queries.ListPullRequestTasks(ctx, db.ListPullRequestTasksParams{
		PullRequestIds: []pgtype.UUID{a.pr.ID}, WorkspaceID: a.project.WorkspaceID, ProjectID: a.project.ID,
	})
	for _, link := range links {
		content.Tasks = append(content.Tasks, versionContentTask{IssueID: link.ID, PullRequests: []int32{a.pr.PrNumber}})
	}
	return content, err
}

// adoptArrivedCard makes the release line's card the version's task and moves
// it when its workflow has the branch's step.
func (h *Handler) adoptArrivedCard(ctx context.Context, a arrival, road ReleaseRoad, card db.Issue, person pgtype.UUID, record func(context.Context, *db.Queries, db.Issue) (db.ProjectVersion, error)) error {
	target, err := h.forwardStep(ctx, card, road, a.base())
	if err != nil {
		return err
	}
	tx, err := h.beginWakeupWrite(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if _, err := record(ctx, qtx, card); err != nil {
		return err
	}
	if err := disableAutoComplete(ctx, qtx, card, "member", person); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	h.publishVersionsChanged(a.project.WorkspaceID, a.project.ID, "system", "")
	h.publishHandoffsChanged(a.project.WorkspaceID, linkActor{Type: "system"}, card.ID)
	if target == "" {
		return nil
	}
	waits, err := h.skippedPerson(ctx, card, target)
	if err != nil {
		return err
	}
	if waits != nil {
		target = waits.Step
	}
	if target != card.Status {
		if card, _, err = h.moveByWorkflow(ctx, card, target, "version_arrival"); err != nil {
			return err
		}
	}
	if waits != nil {
		h.noteKeptForPerson(ctx, card, waits, arrivalNumber(a.pr))
	}
	return nil
}

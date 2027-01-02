package issueworkflow

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// A person's step holds for agents.
//
// A step is a person's when its handler is one: a member, or the project lead
// or creator when that is a member. An agent may not take a task
//   - off a person's step, except back to an earlier step or to cancelled;
//   - forward over a person's step of the task's lane.
//
// A task has been through a person's step once somebody else than an agent
// moved it on from there, or placed it further on. It is a matter of where the
// task stands: once it went back before the step, for any reason, it has to go
// through the step again.
//
// Blocked and cancelled, and custom statuses that close a task, are not steps
// of the way: a task on one of them stands where it was before.
//
// Nor may an agent change the road instead of the step: give a sorted task a
// lane that leaves out a person's step it has ahead, take it out of a project
// with such a step ahead, or bring it into one further on than a person's step.
// "Ahead" is always what Definition.personSteps says.

// PersonStepQuerier is what judging an agent's move reads.
type PersonStepQuerier interface {
	issuestatus.Querier
	GetLastIssueStepAmong(ctx context.Context, arg db.GetLastIssueStepAmongParams) (string, error)
	HasIssueBeenOnStep(ctx context.Context, arg db.HasIssueBeenOnStepParams) (bool, error)
	IsAgentPlacementWithPullRequest(ctx context.Context, arg db.IsAgentPlacementWithPullRequestParams) (bool, error)
	GetUser(ctx context.Context, id pgtype.UUID) (db.User, error)
}

// WaitsForPersonError refuses an agent's move that would skip a person. Agents
// read its message verbatim, so it says to stop.
type WaitsForPersonError struct {
	// Step is the person's step, Target where the agent wanted to go; empty
	// when it wanted the task out of the workflow.
	Step, StepName string
	Target         string
	// PersonID holds the step; Person is their name, empty when unknown.
	PersonID pgtype.UUID
	Person   string
	// There is true when the task is on the step already.
	There bool
	// Act is what was refused; empty is a move.
	Act PersonAct
	// Lane is the lane refused; empty when the task's lane was to be cleared.
	Lane string
}

// PersonAct is what an agent tried other than a move.
type PersonAct string

const (
	ActPass  PersonAct = "pass"
	ActLane  PersonAct = "lane"
	ActLeave PersonAct = "leave"
	ActEnter PersonAct = "enter"
)

func (e *WaitsForPersonError) Error() string {
	person := e.Person
	if person == "" {
		person = "a person"
	}
	step := statusLabel(e.StepName, e.Step)
	act := fmt.Sprintf("moved to %q", e.Target)
	switch {
	case e.Act == ActEnter:
		return fmt.Sprintf("in that project a task has to go through %s first, where it waits for %s, so this one was not moved there on %q. "+
			"Do not try again with that status and do not look for another way: move it there on %q or on a step before it, or stop here.",
			step, person, e.Target, e.Step)
	case e.Act == ActLane && e.Lane == "":
		act = "taken off its lane"
	case e.Act == ActLane:
		act = fmt.Sprintf("put on lane %q, which leaves that step out", e.Lane)
	case e.Act == ActPass:
		act = "passed on"
	case e.Act == ActLeave:
		act = "taken out of its project"
	case e.Target == "":
		act = "taken away"
	}
	if e.There {
		return fmt.Sprintf("this task is on %s and waits for %s, so it was not %s. "+
			"Only a person can take it further from there. Do not try again and do not look for another way: stop here, and leave a comment if %s needs to know something.",
			step, person, act, person)
	}
	return fmt.Sprintf("this task has to go through %s first, where it waits for %s, so it was not %s. "+
		"Do not try again and do not look for another way: move it to %q when your work is done, then stop.",
		step, person, act, e.Step)
}

// PersonOf is the member a step waits for. ok is false for a step an agent or
// a squad holds, or that nobody does.
func PersonOf(step Step, project db.Project, issue db.Issue) (pgtype.UUID, bool) {
	kind, id, ok := ResolveHandler(step, project, issue.CreatorType, issue.CreatorID)
	return id, ok && kind == HandlerMember
}

// personRoad is the way one task has before it, with the people on it.
type personRoad struct {
	ctx      context.Context
	q        PersonStepQuerier
	def      *Definition
	project  db.Project
	issue    db.Issue
	resolver *issuestatus.Resolver
}

// newPersonRoad is nil when no person holds a step of def for the issue.
func newPersonRoad(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue) *personRoad {
	if def == nil {
		return nil
	}
	r := &personRoad{ctx: ctx, q: q, def: def, project: project, issue: issue, resolver: issuestatus.NewResolver(issue.WorkspaceID)}
	if !slices.ContainsFunc(def.Steps, r.holds) {
		return nil
	}
	return r
}

func (r *personRoad) holds(s Step) bool {
	_, ok := PersonOf(s, r.project, r.issue)
	return ok
}

func (r *personRoad) offPath(key string) bool {
	effective := r.resolver.Effective(r.ctx, r.q, key)
	return effective == issuestatus.Blocked || effective == issuestatus.Cancelled
}

func (r *personRoad) path(lane, from, target string) personPath {
	return personPath{lane: lane, from: from, target: target, holds: r.holds, offPath: r.offPath}
}

// keys are the steps of the way after the given board position.
func (r *personRoad) keys(after int) []string {
	out := []string{}
	for i, s := range r.def.Steps {
		if i > after && !r.offPath(s.StatusKey) {
			out = append(out, s.StatusKey)
		}
	}
	return out
}

// placeOf is the step a task on the status stands on: the last one it was on
// for a status that is not on the way, empty when it was on none.
func (r *personRoad) placeOf(status string) (string, error) {
	if r.def.Has(status) && !r.offPath(status) {
		return status, nil
	}
	last, err := r.q.GetLastIssueStepAmong(r.ctx, db.GetLastIssueStepAmongParams{
		IssueID: r.issue.ID, WorkspaceID: r.issue.WorkspaceID, StatusKeys: r.keys(-1),
	})
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return "", err
	}
	return last, nil
}

// standing is where the task is judged from. Work an agent created past a
// person's step, with its pull request, went through none: nobody but agents
// ever placed it.
func (r *personRoad) standing() (string, error) {
	from, err := r.placeOf(r.issue.Status)
	if err != nil || from == "" || r.issue.CreatorType != "agent" {
		return from, err
	}
	if at := r.def.index(from); r.holds(r.def.Steps[at]) {
		return from, nil
	}
	skipped, held := r.def.personStepBefore(r.path(r.issue.LaneKey.String, "", from))
	if !held {
		return from, nil
	}
	upTo := r.def.index(skipped.StatusKey)
	alone, err := r.q.IsAgentPlacementWithPullRequest(r.ctx, db.IsAgentPlacementWithPullRequestParams{
		IssueID: r.issue.ID, WorkspaceID: r.issue.WorkspaceID, StatusKeys: keysOf(r.def.Steps[:upTo+1]),
	})
	if alone {
		from = ""
	}
	return from, err
}

// refuse is the error for a step that waits for a person.
func (r *personRoad) refuse(step Step, e WaitsForPersonError) error {
	e.Step, e.StepName = step.StatusKey, r.def.StepName(step.StatusKey, r.resolver.Name(r.ctx, r.q, step.StatusKey))
	e.There = e.Act != ActEnter && step.StatusKey == r.issue.Status
	e.PersonID, _ = PersonOf(step, r.project, r.issue)
	if user, err := r.q.GetUser(r.ctx, e.PersonID); err == nil {
		e.Person = user.Name
	}
	return &e
}

// CheckPersonSteps tells whether an agent may move the issue to target under
// def, the workflow it follows; a *WaitsForPersonError when it may not. A nil
// def has no steps to hold.
func CheckPersonSteps(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue, target string) error {
	r := newPersonRoad(ctx, q, def, project, issue)
	if r == nil || target == issue.Status {
		return nil
	}
	from, err := r.standing()
	if err != nil {
		return err
	}
	effective := r.resolver.Effective(ctx, q, target)
	if effective == issuestatus.Blocked && r.resolver.Effective(ctx, q, issue.Status) == issuestatus.Blocked {
		return nil
	}
	if err := r.resolver.Err(); err != nil {
		return err
	}
	path := r.path(issue.LaneKey.String, from, target)
	path.cancels = effective == issuestatus.Cancelled
	if step, held := def.personStepBefore(path); held {
		return r.refuse(step, WaitsForPersonError{Target: target})
	}
	return nil
}

// CheckLeaving tells whether an agent may take the issue out of def, such as to
// another project. Not with a person's step ahead, unless the work has not
// begun: the task never went further than the first step that is handed to
// somebody.
func CheckLeaving(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue) error {
	r := newPersonRoad(ctx, q, def, project, issue)
	if r == nil {
		return nil
	}
	from, err := r.standing()
	if err != nil {
		return err
	}
	waits := r.def.personSteps(r.path(issue.LaneKey.String, from, ""))
	at := def.index(from)
	if at >= 0 && r.holds(def.Steps[at]) {
		waits = []Step{def.Steps[at]}
	} else if first := r.firstHanded(); at <= first && len(waits) > 0 {
		begun, err := q.HasIssueBeenOnStep(ctx, db.HasIssueBeenOnStepParams{
			IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, StatusKeys: r.keys(first),
		})
		if err != nil {
			return err
		}
		if !begun {
			waits = nil
		}
	}
	if err := r.resolver.Err(); err != nil {
		return err
	}
	if len(waits) == 0 {
		return nil
	}
	return r.refuse(waits[0], WaitsForPersonError{Act: ActLeave})
}

// firstHanded is the board position of the first step of the task's lane that
// is handed to somebody.
func (r *personRoad) firstHanded() int {
	lane, hasLanes := r.def.LaneOf(r.issue.LaneKey.String)
	return slices.IndexFunc(r.def.Steps, func(s Step) bool {
		return s.HandsOff() && !r.offPath(s.StatusKey) && (!hasLanes || s.Takes(lane.Key))
	})
}

// CheckEntering tells whether an agent may bring the issue under def, the
// workflow of another project, on the status: it has been through none of its
// steps, whatever it did elsewhere. A status that is not on the way counts as
// the step a later move would be judged from.
func CheckEntering(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue, status string) error {
	r := newPersonRoad(ctx, q, def, project, issue)
	if r == nil {
		return nil
	}
	place, err := r.placeOf(status)
	if err != nil {
		return err
	}
	step, held := def.personStepBefore(r.path(issue.LaneKey.String, "", place))
	if err := r.resolver.Err(); err != nil {
		return err
	}
	if !held {
		return nil
	}
	return r.refuse(step, WaitsForPersonError{Act: ActEnter, Target: status})
}

// CheckLane tells whether an agent may put the issue on another lane of def,
// or take it off its own with an empty one. The first sorting is free; after
// it, no person's step the task has ahead or stands on may drop out. Without a
// lane the next sorting would be free again, so clearing one is judged as a
// change to each of the others.
func CheckLane(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue, lane string) error {
	r := newPersonRoad(ctx, q, def, project, issue)
	sorted := func(l Lane) bool { return l.Key == issue.LaneKey.String }
	if r == nil || lane == issue.LaneKey.String || !slices.ContainsFunc(def.Lanes, sorted) {
		return nil
	}
	from, err := r.standing()
	if err != nil {
		return err
	}
	waits := func(lane string) []Step {
		steps := def.personSteps(r.path(lane, from, ""))
		if at := def.index(from); at >= 0 && r.holds(def.Steps[at]) && def.Steps[at].Takes(lane) {
			steps = append([]Step{def.Steps[at]}, steps...)
		}
		return steps
	}
	lanes := []Lane{{Key: lane}}
	if lane == "" {
		lanes = def.Lanes
	}
	now := waits(issue.LaneKey.String)
	kept := make([][]Step, len(lanes))
	for i, l := range lanes {
		kept[i] = waits(l.Key)
	}
	if err := r.resolver.Err(); err != nil {
		return err
	}
	for _, step := range now {
		for _, steps := range kept {
			if !slices.ContainsFunc(steps, func(s Step) bool { return s.StatusKey == step.StatusKey }) {
				return r.refuse(step, WaitsForPersonError{Act: ActLane, Lane: lane})
			}
		}
	}
	return nil
}

// CheckPassingOn tells whether an agent may pass the issue on and leave it
// where it is: its work here then counts as finished, so no person's step may
// be left before the end of the workflow.
func CheckPassingOn(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue) error {
	err := CheckPersonSteps(ctx, q, def, project, issue, issuestatus.Done)
	var refused *WaitsForPersonError
	if errors.As(err, &refused) {
		refused.Act = ActPass
	}
	return err
}

type personPath struct {
	lane string
	// from is where the task stands, empty before the first step. target is
	// empty for the whole way ahead.
	from, target string
	cancels      bool
	holds        func(Step) bool
	offPath      func(string) bool
}

// personStepBefore is the first person's step that keeps an agent from taking
// a task from p.from to p.target.
func (d Definition) personStepBefore(p personPath) (Step, bool) {
	at, to := d.index(p.from), d.index(p.target)
	if p.cancels || p.target == p.from {
		return Step{}, false
	}
	if at >= 0 && p.holds(d.Steps[at]) {
		// Back means earlier on the board. A target the workflow does not
		// list is not known to be.
		if to >= 0 && to < at {
			return Step{}, false
		}
		return d.Steps[at], true
	}
	if to < 0 || p.offPath(p.target) {
		return Step{}, false
	}
	if steps := d.personSteps(p); len(steps) > 0 {
		return steps[0], true
	}
	return Step{}, false
}

// personSteps are the person's steps between p.from and p.target, neither
// included; all those after p.from without a target.
func (d Definition) personSteps(p personPath) []Step {
	at, to := d.index(p.from), d.index(p.target)
	if p.target == "" {
		to = len(d.Steps)
	}
	lane, hasLanes := d.LaneOf(p.lane)
	view := d.ForLane(p.lane, p.from)
	var out []Step
	for at < to {
		// The workflow's own choice of a next step is the way; without one, the
		// board is.
		next := at + 1
		if at >= 0 {
			if own, ok := view.Step(d.Steps[at].StatusKey); ok {
				if i := d.index(own.NextStatusKey); i > at && i <= to {
					next = i
				}
			}
		}
		at = next
		if at >= to {
			break
		}
		step := d.Steps[at]
		if step.Optional || (hasLanes && !step.Takes(lane.Key)) || p.offPath(step.StatusKey) {
			continue
		}
		if p.holds(step) {
			out = append(out, step)
		}
	}
	return out
}

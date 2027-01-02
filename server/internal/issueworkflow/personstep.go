package issueworkflow

import (
	"context"
	"errors"
	"fmt"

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

// PersonStepQuerier is what judging an agent's move reads.
type PersonStepQuerier interface {
	issuestatus.Querier
	GetLastIssueStepAmong(ctx context.Context, arg db.GetLastIssueStepAmongParams) (string, error)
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
	// Passing is set when the task was to be passed on rather than moved.
	Passing bool
}

func (e *WaitsForPersonError) Error() string {
	person := e.Person
	if person == "" {
		person = "a person"
	}
	step := statusLabel(e.StepName, e.Step)
	act := fmt.Sprintf("moved to %q", e.Target)
	switch {
	case e.Passing:
		act = "passed on"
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

// CheckPersonSteps tells whether an agent may move the issue to target under
// def, the workflow it follows; a *WaitsForPersonError when it may not. A nil
// def has no steps to hold.
func CheckPersonSteps(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue, target string) error {
	if def == nil || target == issue.Status {
		return nil
	}
	holds := func(s Step) bool { _, ok := PersonOf(s, project, issue); return ok }
	held := false
	for _, s := range def.Steps {
		held = held || holds(s)
	}
	if !held {
		return nil
	}
	resolver := issuestatus.NewResolver(issue.WorkspaceID)
	offPath := func(key string) bool {
		effective := resolver.Effective(ctx, q, key)
		return effective == issuestatus.Blocked || effective == issuestatus.Cancelled
	}
	from := issue.Status
	if !def.Has(from) || offPath(from) {
		keys := []string{}
		for _, s := range def.Steps {
			if !offPath(s.StatusKey) {
				keys = append(keys, s.StatusKey)
			}
		}
		last, err := q.GetLastIssueStepAmong(ctx, db.GetLastIssueStepAmongParams{
			IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, StatusKeys: keys,
		})
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		// Nothing known: the task has been through no step.
		from = last
	}
	if resolver.Effective(ctx, q, target) == issuestatus.Blocked && resolver.Effective(ctx, q, issue.Status) == issuestatus.Blocked {
		return nil
	}
	if err := resolver.Err(); err != nil {
		return err
	}
	step, held := def.personStepBefore(personPath{
		lane: issue.LaneKey.String, from: from, target: target, holds: holds, offPath: offPath,
		cancels: resolver.Effective(ctx, q, target) == issuestatus.Cancelled,
	})
	if !held {
		return nil
	}
	refused := &WaitsForPersonError{
		Step: step.StatusKey, StepName: resolver.Name(ctx, q, step.StatusKey), Target: target,
		There: step.StatusKey == issue.Status,
	}
	refused.PersonID, _ = PersonOf(step, project, issue)
	if user, err := q.GetUser(ctx, refused.PersonID); err == nil {
		refused.Person = user.Name
	}
	return refused
}

// CheckLeaving tells whether an agent may take the issue out of def, such as to
// another project; not from a person's step.
func CheckLeaving(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue) error {
	return CheckPersonSteps(ctx, q, def, project, issue, "")
}

// CheckPassingOn tells whether an agent may pass the issue on and leave it
// where it is: its work here then counts as finished, so no person's step may
// be left before the end of the workflow.
func CheckPassingOn(ctx context.Context, q PersonStepQuerier, def *Definition, project db.Project, issue db.Issue) error {
	err := CheckPersonSteps(ctx, q, def, project, issue, issuestatus.Done)
	var refused *WaitsForPersonError
	if errors.As(err, &refused) {
		refused.Passing = true
	}
	return err
}

type personPath struct {
	lane string
	// from is where the task stands, empty before the first step.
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
	lane, hasLanes := d.LaneOf(p.lane)
	view := d.ForLane(p.lane, p.from)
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
			return step, true
		}
	}
	return Step{}, false
}

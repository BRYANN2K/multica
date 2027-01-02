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

// An agent may not loosen a person's hold either (personstep.go). What a
// workflow in force asks of a task is compared with what it would ask after a
// change: every person's step a task has to go through today must still be one
// it has to go through, on the same lane, from and to the same steps.

// LooseningQuerier is what comparing two workflows reads.
type LooseningQuerier interface {
	issuestatus.Querier
	Querier
}

// InForce is a workflow as the tasks of a project follow it. The project says
// who its lead is; it may be empty.
type InForce struct {
	Def     Definition
	Project db.Project
}

// LoosensPersonError refuses an agent's change to a workflow in force. Agents
// read its message verbatim, so it says to stop.
type LoosensPersonError struct {
	WorkflowID pgtype.UUID
	Workflow   string
	// Step is the person's step that would hold less.
	Step, StepName string
	// Why says what would loosen it.
	Why string
	// Remedy is how a person can still make the change.
	Remedy string
}

func (e *LoosensPersonError) Error() string {
	remedy := e.Remedy
	if remedy == "" {
		remedy = "leave a comment that asks a person to make it, then stop"
	}
	return fmt.Sprintf("this change would loosen a person's hold on tasks of workflow %q: %s. "+
		"Only a person can put it in force. Do not try again and do not look for another way: %s.", e.Workflow, e.Why, remedy)
}

type loosening struct {
	ctx         context.Context
	q           LooseningQuerier
	workspaceID pgtype.UUID
	resolver    *issuestatus.Resolver
	// seen are the studios being compared, so that workflows naming each other
	// end.
	seen map[string]bool
	// def is the workflow whose steps are being named.
	def Definition
}

// CheckLoosening tells whether an agent may put after in force where before is;
// a *LoosensPersonError when a person's step would hold less. moved names the
// status the tasks on a dropped one are put on.
func CheckLoosening(ctx context.Context, q LooseningQuerier, workspaceID pgtype.UUID, before, after InForce, moved map[string]string) error {
	l := newLoosening(ctx, q, workspaceID)
	if err := l.compare(before, after, moved); err != nil {
		return err
	}
	return l.resolver.Err()
}

// CheckLooseningStudios is CheckLoosening for the studios alone, as for the
// pipeline of a project, whose own steps no task follows.
func CheckLooseningStudios(ctx context.Context, q LooseningQuerier, workspaceID pgtype.UUID, before, after InForce) error {
	l := newLoosening(ctx, q, workspaceID)
	if err := l.studios(before, after); err != nil {
		return err
	}
	return l.resolver.Err()
}

func newLoosening(ctx context.Context, q LooseningQuerier, workspaceID pgtype.UUID) *loosening {
	return &loosening{ctx: ctx, q: q, workspaceID: workspaceID, resolver: issuestatus.NewResolver(workspaceID), seen: map[string]bool{}}
}

func (l *loosening) offPath(key string) bool {
	effective := l.resolver.Effective(l.ctx, l.q, key)
	return effective == issuestatus.Blocked || effective == issuestatus.Cancelled
}

// name is what the workflow in force calls the step.
func (l *loosening) name(key string) string {
	return l.def.StepName(key, l.resolver.Name(l.ctx, l.q, key))
}

func (l *loosening) label(key string) string {
	return statusLabel(l.name(key), key)
}

func (l *loosening) compare(before, after InForce, moved map[string]string) error {
	// A step the creator holds is a person's for the tasks members create.
	for _, creator := range []string{"member", "agent"} {
		if err := l.compareFor(before, after, moved, creator); err != nil {
			return err
		}
	}
	return l.studios(before, after)
}

func holdsFor(w InForce, creator string) func(Step) bool {
	issue := db.Issue{CreatorType: creator, CreatorID: pgtype.UUID{Bytes: [16]byte{1}, Valid: true}}
	return func(s Step) bool { _, ok := PersonOf(s, w.Project, issue); return ok }
}

func (l *loosening) compareFor(before, after InForce, moved map[string]string, creator string) error {
	l.def = before.Def
	was, is := holdsFor(before, creator), holdsFor(after, creator)
	if !slices.ContainsFunc(before.Def.Steps, was) {
		return nil
	}
	refuse := func(step Step, why string) error {
		return &LoosensPersonError{
			WorkflowID: before.Def.ID, Workflow: before.Def.Name,
			Step: step.StatusKey, StepName: l.name(step.StatusKey), Why: why,
		}
	}

	// The tasks without a lane, then those of each lane.
	lanes := []string{""}
	for _, lane := range before.Def.Lanes {
		lanes = append(lanes, lane.Key)
	}
	takes := func(d Definition, s Step, lane string) bool {
		at, ok := d.LaneOf(lane)
		return !ok || s.Takes(at.Key)
	}
	for _, step := range before.Def.Steps {
		if !was(step) {
			continue
		}
		name := l.label(step.StatusKey)
		now, listed := after.Def.Step(step.StatusKey)
		switch {
		case !listed:
			return refuse(step, name+" would no longer be a step")
		case !is(now):
			return refuse(step, "a person would no longer handle "+name)
		case now.Optional && !step.Optional:
			return refuse(step, name+" would become optional")
		case now.Gate == GateChecks && step.Gate != GateChecks:
			return refuse(step, "tasks would leave "+name+" by their checks")
		}
		everywhere := true
		for _, lane := range lanes {
			if !takes(before.Def, step, lane) {
				everywhere = false
			} else if !takes(after.Def, now, lane) {
				if lane == "" {
					return refuse(step, "tasks without a lane would no longer go through "+name)
				}
				return refuse(step, fmt.Sprintf("lane %q would leave out %s", lane, name))
			}
		}
		// The first sorting is free, so a new lane opens a way for every task
		// that has none yet.
		for _, lane := range after.Def.Lanes {
			if everywhere && !step.Optional && !slices.Contains(lanes, lane.Key) && !now.Takes(lane.Key) {
				return refuse(step, fmt.Sprintf("the new lane %q would leave out %s", lane.Key, name))
			}
		}
	}

	// Where each step leads: a new order or a new next step must not open a way
	// by a person's step.
	places := []string{""}
	for _, s := range before.Def.Steps {
		if !l.offPath(s.StatusKey) {
			places = append(places, s.StatusKey)
		}
	}
	type start struct{ was, is, name string }
	starts := []start{}
	for _, key := range places {
		if key == "" || after.Def.Has(key) {
			starts = append(starts, start{key, key, key})
		}
	}
	for from, to := range moved {
		if to == "" || after.Def.Has(from) || !after.Def.Has(to) || l.offPath(to) {
			continue
		}
		place := from
		if !slices.Contains(places, from) {
			place = ""
		}
		starts = append(starts, start{place, to, from})
	}
	targets := slices.DeleteFunc(slices.Clone(places), func(key string) bool { return key != "" && !after.Def.Has(key) })
	for _, lane := range lanes {
		for _, from := range starts {
			for _, to := range targets {
				old := personPath{lane: lane, from: from.was, target: to, holds: was, offPath: l.offPath}
				due := before.Def.personSteps(old)
				if len(due) == 0 {
					continue
				}
				next := old
				next.from, next.holds = from.is, is
				kept := after.Def.personSteps(next)
				for _, step := range due {
					if step.StatusKey == from.is || slices.ContainsFunc(kept, func(s Step) bool { return s.StatusKey == step.StatusKey }) {
						continue
					}
					return refuse(step, l.wayBy(step.StatusKey, from.name, to))
				}
			}
		}
	}
	return nil
}

func (l *loosening) wayBy(step, from, to string) string {
	why := "tasks"
	if from != "" {
		why += " on " + l.label(from)
	}
	if to != "" {
		return why + " could reach " + l.label(to) + " without going through " + l.label(step)
	}
	return why + " would no longer have to go through " + l.label(step)
}

// studios compares the child workflows the steps name. One that is no longer
// named is compared with what its step names instead, if anything.
func (l *loosening) studios(before, after InForce) error {
	sameLead := before.Project.LeadType == after.Project.LeadType && before.Project.LeadID == after.Project.LeadID
	for _, step := range before.Def.Steps {
		child := step.ChildWorkflowID
		if child == "" || l.seen[child] {
			continue
		}
		kept := slices.ContainsFunc(after.Def.Steps, func(s Step) bool { return s.ChildWorkflowID == child })
		if kept && sameLead {
			continue
		}
		l.seen[child] = true
		was, ok, err := l.load(child)
		if err != nil {
			return err
		}
		if !ok {
			continue
		}
		is := was
		if !kept {
			now, _ := after.Def.Step(step.StatusKey)
			if is, _, err = l.load(now.ChildWorkflowID); err != nil {
				return err
			}
		}
		if err := l.compare(InForce{was, before.Project}, InForce{is, after.Project}, nil); err != nil {
			return err
		}
	}
	return nil
}

func (l *loosening) load(id string) (Definition, bool, error) {
	var key pgtype.UUID
	if id == "" || key.Scan(id) != nil {
		return Definition{}, false, nil
	}
	row, err := l.q.GetIssueWorkflow(l.ctx, db.GetIssueWorkflowParams{ID: key, WorkspaceID: l.workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Definition{}, false, nil
	}
	if err != nil {
		return Definition{}, false, err
	}
	def, err := Decode(row)
	return def, err == nil, err
}

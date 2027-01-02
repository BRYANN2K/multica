package issueworkflow

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

type looseningStore struct{ personStepStore }

func (looseningStore) GetIssueWorkflow(context.Context, db.GetIssueWorkflowParams) (db.IssueWorkflow, error) {
	return db.IssueWorkflow{}, pgx.ErrNoRows
}

func (looseningStore) GetDefaultIssueWorkflow(context.Context, pgtype.UUID) (db.IssueWorkflow, error) {
	return db.IssueWorkflow{}, pgx.ErrNoRows
}

func (looseningStore) GetProjectInWorkspace(context.Context, db.GetProjectInWorkspaceParams) (db.Project, error) {
	return db.Project{}, pgx.ErrNoRows
}

// Whatever its words, a workflow in force keeps what its person's steps hold.
func TestLooseningAPersonsStep(t *testing.T) {
	lead := func(kind string) db.Project {
		return db.Project{LeadType: pgtype.Text{String: kind, Valid: kind != ""}, LeadID: testPerson}
	}
	for _, w := range [][5]string{
		{"střih", "zkouška", "balení", "pokladna", "odeslání"},
		{"裁断", "試着", "梱包", "会計", "発送"},
	} {
		at := func(d *Definition, key string) *Step { return &d.Steps[d.index(key)] }
		swap := func(a, b string) func(*Definition) {
			return func(d *Definition) {
				i, j := d.index(a), d.index(b)
				d.Steps[i], d.Steps[j] = d.Steps[j], d.Steps[i]
			}
		}
		drop := func(key string) func(*Definition) {
			return func(d *Definition) { d.Steps = slices.Delete(d.Steps, d.index(key), d.index(key)+1) }
		}
		for name, tc := range map[string]struct {
			before, after func(*Definition)
			moved         map[string]string
			lead, next    db.Project
			want          string
		}{
			"nothing": {},
			"words, looks and an agent's step": {after: func(d *Definition) {
				d.Name = "Jiné"
				at(d, w[0]).Instructions = "Pomalu."
				d.Lanes[0].Name = "Vše"
				d.Steps = slices.Insert(d.Steps, d.index(w[1]), agentsStep("kontrola"))
			}},
			"another person":                  {after: func(d *Definition) { at(d, w[1]).Handler.ID = uuidText(testRobot) }},
			"one more person":                 {after: func(d *Definition) { *at(d, w[2]) = personsStep(w[2]) }},
			"the step goes":                   {after: drop(w[1]), want: w[1]},
			"an agent's step goes":            {after: drop(w[2])},
			"to an agent":                     {after: func(d *Definition) { *at(d, w[3]) = agentsStep(w[3]) }, want: w[3]},
			"to nobody":                       {after: func(d *Definition) { at(d, w[1]).Handler = Handler{Type: HandlerNone} }, want: w[1]},
			"optional":                        {after: func(d *Definition) { at(d, w[1]).Optional = true }, want: w[1]},
			"optional before":                 {before: func(d *Definition) { at(d, w[1]).Optional = true }},
			"optional before, out of a lane":  {before: func(d *Definition) { at(d, w[1]).Optional = true }, after: func(d *Definition) { at(d, w[1]).LaneKeys = []string{"both"} }, want: w[1]},
			"by its checks":                   {after: func(d *Definition) { at(d, w[1]).Gate = GateChecks }, want: w[1]},
			"out of a lane":                   {after: func(d *Definition) { at(d, w[1]).LaneKeys = []string{"both", "too"} }, want: w[1]},
			"into one more lane":              {after: func(d *Definition) { at(d, w[1]).LaneKeys = nil }},
			"another lane by default":         {after: func(d *Definition) { d.DefaultLaneKey = "none" }, want: w[1]},
			"a lane goes, the default has it": {after: func(d *Definition) { d.Lanes = slices.Delete(d.Lanes, 1, 2) }},
			"jumped over by a next step":      {after: func(d *Definition) { at(d, w[0]).NextStatusKey = w[2] }, want: w[1]},
			"jumped over from the start":      {after: func(d *Definition) { at(d, "backlog").NextStatusKey = w[4] }, want: w[1]},
			"a next step that leads to it":    {after: func(d *Definition) { at(d, w[0]).NextStatusKey = w[1] }},
			"moved behind what it guards":     {after: swap(w[1], w[2]), want: w[1]},
			"moved before":                    {after: swap(w[0], w[1]), want: w[1]},
			"tasks put past it":               {after: drop(w[0]), moved: map[string]string{w[0]: w[2]}, want: w[1]},
			"tasks put before it":             {after: drop(w[0]), moved: map[string]string{w[0]: "todo"}},
			"tasks put on it":                 {after: drop(w[0]), moved: map[string]string{w[0]: w[1]}},
			"tasks past it stay past it":      {after: drop(w[2]), moved: map[string]string{w[2]: w[3]}},
			"a lead who is a person": {before: func(d *Definition) { at(d, w[1]).Handler = Handler{Type: HandlerProjectLead} },
				lead: lead("member"), next: lead("agent"), want: w[1]},
			"a lead for another person": {before: func(d *Definition) { at(d, w[1]).Handler = Handler{Type: HandlerProjectLead} },
				lead: lead("member"), next: lead("member")},
			"a lead who is an agent": {before: func(d *Definition) { at(d, w[1]).Handler = Handler{Type: HandlerProjectLead} },
				after: func(d *Definition) { *at(d, w[1]) = agentsStep(w[1]) }, lead: lead("agent"), next: lead("agent")},
			"the creator, then an agent": {before: func(d *Definition) { at(d, w[1]).Handler = Handler{Type: HandlerCreator} },
				after: func(d *Definition) { *at(d, w[1]) = agentsStep(w[1]) }, want: w[1]},
			"the creator, then a person": {before: func(d *Definition) { at(d, w[1]).Handler = Handler{Type: HandlerCreator} },
				after: func(d *Definition) { at(d, w[1]).Handler = personsStep("").Handler }},
			"a person, then the creator": {after: func(d *Definition) { at(d, w[1]).Handler = Handler{Type: HandlerCreator} }, want: w[1]},
		} {
			before := laneBoard(w)
			if tc.before != nil {
				tc.before(&before)
			}
			after := before
			after.Steps, after.Lanes = slices.Clone(before.Steps), slices.Clone(before.Lanes)
			if tc.after != nil {
				tc.after(&after)
			}
			err := CheckLoosening(context.Background(), looseningStore{}, pgtype.UUID{}, InForce{before, tc.lead}, InForce{after, tc.next}, tc.moved)
			var loosens *LoosensPersonError
			got := ""
			if errors.As(err, &loosens) {
				got = loosens.Step
				if !strings.Contains(err.Error(), got) || !strings.Contains(err.Error(), before.Name) {
					t.Errorf("%s: %q", name, err)
				}
			} else if err != nil {
				t.Fatal(err)
			}
			if got != tc.want {
				t.Errorf("%s (%s): loosens %q, want %q (%v)", name, w[0], got, tc.want, err)
			}
		}
	}

	// A new lane is a way for every task nobody sorted yet.
	plain := board(agentsStep("naht"), personsStep("blick"), agentsStep("versand"))
	lanes := plain
	lanes.Steps = slices.Clone(plain.Steps)
	lanes.Lanes = []Lane{{Key: "lang"}, {Key: "kurz"}}
	lanes.Steps[3].LaneKeys = []string{"lang"}
	var loosens *LoosensPersonError
	if err := CheckLoosening(context.Background(), looseningStore{}, pgtype.UUID{}, InForce{Def: plain}, InForce{Def: lanes}, nil); !errors.As(err, &loosens) || !strings.Contains(err.Error(), "kurz") {
		t.Errorf("a new lane without the step: %v", err)
	}
	lanes.Steps[3].LaneKeys = nil
	if err := CheckLoosening(context.Background(), looseningStore{}, pgtype.UUID{}, InForce{Def: plain}, InForce{Def: lanes}, nil); err != nil {
		t.Errorf("a new lane with the step: %v", err)
	}
}

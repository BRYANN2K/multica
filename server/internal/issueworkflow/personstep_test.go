package issueworkflow

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// personStepStore is the history and the people a move is judged with.
type personStepStore struct {
	visited []string
	people  map[pgtype.UUID]string
	custom  []db.IssueStatus
	// pullRequest and placed are what the database knows of an agent's task: it
	// has a pull request, and a member moved it.
	pullRequest, placed bool
}

func (s personStepStore) HasIssueBeenOnStep(_ context.Context, arg db.HasIssueBeenOnStepParams) (bool, error) {
	return slices.ContainsFunc(s.visited, func(key string) bool { return slices.Contains(arg.StatusKeys, key) }), nil
}

func (s personStepStore) IsAgentPlacementWithPullRequest(_ context.Context, arg db.IsAgentPlacementWithPullRequestParams) (bool, error) {
	been := slices.ContainsFunc(s.visited, func(key string) bool { return slices.Contains(arg.StatusKeys, key) })
	return s.pullRequest && !s.placed && !been, nil
}

func (s personStepStore) GetLastIssueStepAmong(_ context.Context, arg db.GetLastIssueStepAmongParams) (string, error) {
	for _, key := range slices.Backward(s.visited) {
		if slices.Contains(arg.StatusKeys, key) {
			return key, nil
		}
	}
	return "", pgx.ErrNoRows
}

func (s personStepStore) GetUser(_ context.Context, id pgtype.UUID) (db.User, error) {
	if name, ok := s.people[id]; ok {
		return db.User{ID: id, Name: name}, nil
	}
	return db.User{}, pgx.ErrNoRows
}

func (s personStepStore) GetIssueStatusEntryByKey(_ context.Context, arg db.GetIssueStatusEntryByKeyParams) (db.IssueStatus, error) {
	for _, row := range s.custom {
		if row.Key == arg.Key {
			return row, nil
		}
	}
	return db.IssueStatus{}, pgx.ErrNoRows
}

func (s personStepStore) ListIssueStatusEntries(context.Context, db.ListIssueStatusEntriesParams) ([]db.IssueStatus, error) {
	return s.custom, nil
}
func (personStepStore) SeedIssueStatusEntries(context.Context, pgtype.UUID) error { return nil }
func (personStepStore) ListIssueStatusKeysByCategories(context.Context, db.ListIssueStatusKeysByCategoriesParams) ([]string, error) {
	return nil, nil
}

var (
	testPerson = pgtype.UUID{Bytes: [16]byte{1}, Valid: true}
	testRobot  = pgtype.UUID{Bytes: [16]byte{2}, Valid: true}
)

func personsStep(key string) Step {
	return Step{StatusKey: key, Handler: Handler{Type: HandlerMember, ID: uuidText(testPerson)}}
}

func agentsStep(key string) Step {
	return Step{StatusKey: key, Handler: Handler{Type: HandlerAgent, ID: uuidText(testRobot)}}
}

// board puts steps between the fixed statuses.
func board(middle ...Step) Definition {
	steps := append([]Step{{StatusKey: "backlog"}, {StatusKey: "todo"}}, middle...)
	return Definition{Name: "Werkstatt", Steps: append(steps, Step{StatusKey: "blocked"}, Step{StatusKey: "done"}, Step{StatusKey: "cancelled"})}
}

type personMove struct {
	def      Definition
	from, to string
	lane     string
	visited  []string
	project  db.Project
	creator  string
	custom   []db.IssueStatus
}

// judge is the step the move waits for, or empty.
func (m personMove) judge(t *testing.T) string {
	t.Helper()
	store := personStepStore{visited: m.visited, people: map[pgtype.UUID]string{testPerson: "Žofie Dvořáková"}, custom: m.custom}
	if m.creator == "" {
		m.creator = "agent"
	}
	issue := db.Issue{Status: m.from, LaneKey: pgtype.Text{String: m.lane, Valid: m.lane != ""}, CreatorType: m.creator, CreatorID: testPerson}
	err := CheckPersonSteps(context.Background(), store, &m.def, m.project, issue, m.to)
	var waits *WaitsForPersonError
	if errors.As(err, &waits) {
		return waits.Step
	}
	if err != nil {
		t.Fatal(err)
	}
	return ""
}

// Whatever the number of steps, their names and where the person's one stands,
// an agent goes up to it, never over it and never off it but back.
func TestPersonStepHoldsOnEveryBoard(t *testing.T) {
	words := []string{"sbírka", "縫製", "проверка", "essayage", "bügeln", "sello", "포장"}
	for _, size := range []int{1, 2, 7} {
		for at := range size {
			steps := make([]Step, size)
			for i := range steps {
				steps[i] = agentsStep(words[i])
			}
			steps[at] = personsStep(words[at])
			def := board(steps...)
			for from, a := range def.Steps {
				for to, b := range def.Steps {
					held := at + 2
					want := ""
					switch {
					case a.StatusKey == b.StatusKey, b.StatusKey == "cancelled", a.StatusKey == "blocked", a.StatusKey == "cancelled":
						continue
					case from == held && to > held:
						want = words[at]
					case b.StatusKey == "blocked":
					case from < held && to > held:
						want = words[at]
					}
					if got := (personMove{def: def, from: a.StatusKey, to: b.StatusKey}).judge(t); got != want {
						t.Errorf("%d steps, person at %d: %s to %s waits for %q, want %q", size, at, a.StatusKey, b.StatusKey, got, want)
					}
				}
			}
		}
	}
}

func TestPersonStepRule(t *testing.T) {
	plain := board(agentsStep("naht"), personsStep("blick"), agentsStep("versand"), personsStep("kasse"), agentsStep("archiv"))
	lanes := board(agentsStep("naht"), personsStep("blick"), agentsStep("versand"))
	lanes.Lanes = []Lane{{Key: "lang"}, {Key: "kurz"}}
	lanes.Steps[3].LaneKeys = []string{"lang"}
	jump := board(agentsStep("naht"), personsStep("blick"), agentsStep("versand"))
	jump.Steps[2].NextStatusKey = "versand"
	routed := board(agentsStep("naht"), personsStep("blick"), agentsStep("versand"))
	routed.Steps[2].RouteByInstructions = true
	optional := board(agentsStep("naht"), personsStep("blick"), agentsStep("versand"))
	optional.Steps[3].Optional = true
	relative := func(kind string) Definition {
		return board(agentsStep("naht"), Step{StatusKey: "blick", Handler: Handler{Type: kind}}, agentsStep("versand"))
	}
	lead := func(kind string) db.Project {
		return db.Project{LeadType: pgtype.Text{String: kind, Valid: kind != ""}, LeadID: testPerson}
	}
	parked := []db.IssueStatus{{Key: "liegt", Name: "Liegt", Category: issuestatus.CategoryClosed}}
	pausing := board(agentsStep("naht"), personsStep("blick"), Step{StatusKey: "liegt"}, agentsStep("versand"))

	for name, tc := range map[string]struct {
		move personMove
		want string
	}{
		"to the person's step":                     {personMove{def: plain, from: "naht", to: "blick"}, ""},
		"over two stops at the first":              {personMove{def: plain, from: "naht", to: "archiv"}, "blick"},
		"to the second over the first":             {personMove{def: plain, from: "todo", to: "kasse"}, "blick"},
		"past it, only what is ahead counts":       {personMove{def: plain, from: "versand", to: "done"}, "kasse"},
		"back over a person's step":                {personMove{def: plain, from: "archiv", to: "naht"}, ""},
		"after a return it holds again":            {personMove{def: plain, from: "naht", to: "versand", visited: []string{"blick", "versand", "naht"}}, "blick"},
		"blocked before, over it":                  {personMove{def: plain, from: "blocked", to: "versand", visited: []string{"naht"}}, "blick"},
		"blocked before, on again":                 {personMove{def: plain, from: "blocked", to: "naht", visited: []string{"naht"}}, ""},
		"blocked on it, past it":                   {personMove{def: plain, from: "blocked", to: "versand", visited: []string{"naht", "blick"}}, "blick"},
		"blocked on it, to it again":               {personMove{def: plain, from: "blocked", to: "blick", visited: []string{"naht", "blick"}}, ""},
		"blocked after it, on again":               {personMove{def: plain, from: "blocked", to: "versand", visited: []string{"blick", "versand"}}, ""},
		"blocked with no history":                  {personMove{def: plain, from: "blocked", to: "versand"}, "blick"},
		"cancelled on it, done":                    {personMove{def: plain, from: "cancelled", to: "done", visited: []string{"blick"}}, "blick"},
		"cancel a waiting task":                    {personMove{def: plain, from: "blick", to: "cancelled"}, ""},
		"block a waiting task":                     {personMove{def: plain, from: "blick", to: "blocked"}, "blick"},
		"to a status nobody lists, off it":         {personMove{def: plain, from: "blick", to: "anderswo"}, "blick"},
		"from a status nobody lists":               {personMove{def: plain, from: "anderswo", to: "versand"}, "blick"},
		"a lane that skips it":                     {personMove{def: lanes, from: "naht", to: "versand", lane: "kurz"}, ""},
		"a lane that takes it":                     {personMove{def: lanes, from: "naht", to: "versand", lane: "lang"}, "blick"},
		"no lane yet is the first lane":            {personMove{def: lanes, from: "naht", to: "versand"}, "blick"},
		"placed on it off the lane, it waits":      {personMove{def: lanes, from: "blick", to: "versand", lane: "kurz"}, "blick"},
		"the workflow's own line leads past it":    {personMove{def: jump, from: "naht", to: "versand"}, ""},
		"and only that line":                       {personMove{def: jump, from: "todo", to: "versand"}, ""},
		"routed by instructions, still held":       {personMove{def: routed, from: "naht", to: "versand"}, "blick"},
		"optional, passed by":                      {personMove{def: optional, from: "naht", to: "versand"}, ""},
		"optional, once there it waits":            {personMove{def: optional, from: "blick", to: "versand"}, "blick"},
		"a lead who is a person":                   {personMove{def: relative(HandlerProjectLead), from: "naht", to: "versand", project: lead("member")}, "blick"},
		"a lead who is an agent":                   {personMove{def: relative(HandlerProjectLead), from: "naht", to: "versand", project: lead("agent")}, ""},
		"no lead":                                  {personMove{def: relative(HandlerProjectLead), from: "naht", to: "versand"}, ""},
		"a creator who is a person":                {personMove{def: relative(HandlerCreator), from: "naht", to: "versand", creator: "member"}, "blick"},
		"a creator who is an agent":                {personMove{def: relative(HandlerCreator), from: "naht", to: "versand", creator: "agent"}, ""},
		"no person's step at all":                  {personMove{def: board(agentsStep("naht"), agentsStep("versand")), from: "backlog", to: "done"}, ""},
		"a workspace's own word for cancelled":     {personMove{def: pausing, from: "blick", to: "liegt", custom: parked}, ""},
		"from that word, judged as before it":      {personMove{def: pausing, from: "liegt", to: "versand", visited: []string{"naht", "liegt"}, custom: parked}, "blick"},
		"from that word, past the person, onwards": {personMove{def: pausing, from: "liegt", to: "done", visited: []string{"versand", "liegt"}, custom: parked}, ""},
	} {
		if got := tc.move.judge(t); got != tc.want {
			t.Errorf("%s: waits for %q, want %q", name, got, tc.want)
		}
	}
}

func TestPersonStepRefusalTellsToStop(t *testing.T) {
	def := board(agentsStep("naht"), personsStep("blick"))
	store := personStepStore{people: map[pgtype.UUID]string{testPerson: "Žofie Dvořáková"}}
	ctx := context.Background()
	for from, err := range map[string]error{
		"over":    CheckPersonSteps(ctx, store, &def, db.Project{}, db.Issue{Status: "naht"}, issuestatus.Done),
		"off":     CheckPersonSteps(ctx, store, &def, db.Project{}, db.Issue{Status: "blick"}, issuestatus.Done),
		"away":    CheckLeaving(ctx, store, &def, db.Project{}, db.Issue{Status: "blick"}),
		"passing": CheckPassingOn(ctx, store, &def, db.Project{}, db.Issue{Status: "naht"}),
	} {
		if err == nil {
			t.Errorf("%s: not refused", from)
			continue
		}
		for _, part := range []string{`"blick"`, "Žofie Dvořáková", "Do not try again", "stop"} {
			if !strings.Contains(err.Error(), part) {
				t.Errorf("%s: %q does not say %q", from, err, part)
			}
		}
	}
	if err := CheckLeaving(ctx, store, &def, db.Project{}, db.Issue{Status: "naht"}); err != nil {
		t.Errorf("an agent's step may be left: %v", err)
	}
	if err := CheckPersonSteps(ctx, store, nil, db.Project{}, db.Issue{Status: "naht"}, issuestatus.Done); err != nil {
		t.Errorf("no workflow, no rule: %v", err)
	}
}

func TestOptionalStepIsStoredAndKept(t *testing.T) {
	def := board(agentsStep("naht"), personsStep("blick"))
	yes, no := true, false
	write := func(prev Definition, given *bool) Definition {
		next := Definition{Name: prev.Name, Steps: slices.Clone(prev.Steps)}
		for i := range next.Steps {
			next.Steps[i].StepFactory = StepFactory{}
		}
		if err := MergeFactory(&next, prev, FactoryInput{}, map[string]StepFactoryInput{"blick": {Optional: given}}, nil, ""); err != nil {
			t.Fatal(err)
		}
		raw, err := EncodeFactory(next)
		if err != nil {
			t.Fatal(err)
		}
		ApplyStoredFactory(&next, raw)
		return next
	}
	stored := write(def, &yes)
	for i, want := range []struct {
		given *bool
		then  bool
	}{{nil, true}, {&no, false}} {
		if step, _ := write(stored, want.given).Step("blick"); step.Optional != want.then {
			t.Errorf("write %d: optional = %v, want %v", i, step.Optional, want.then)
		}
	}
	words := " when a screen changes "
	given := func(text *string) map[string]StepFactoryInput {
		return map[string]StepFactoryInput{"blick": {Condition: text}}
	}
	if err := MergeFactory(&def, def, FactoryInput{}, given(&words), nil, ""); err != nil {
		t.Fatal(err)
	}
	next := Definition{Name: def.Name, Steps: slices.Clone(def.Steps)}
	if err := MergeFactory(&next, def, FactoryInput{}, given(nil), nil, ""); err != nil {
		t.Fatal(err)
	}
	if step, _ := next.Step("blick"); step.Condition != "when a screen changes" {
		t.Errorf("condition = %q, want it kept and trimmed", step.Condition)
	}
	long := strings.Repeat("a", MaxConditionRunes+1)
	if err := MergeFactory(&next, def, FactoryInput{}, given(&long), nil, ""); err == nil {
		t.Error("a condition that long must be refused")
	}
	if fmt.Sprint(def.Steps[3].Optional) != "false" {
		t.Error("a person's step holds unless the workflow says otherwise")
	}
}

// laneBoard is work, a first look, packing, a second look, sending; the lanes
// differ in the looks they take.
func laneBoard(words [5]string) Definition {
	def := board(agentsStep(words[0]), personsStep(words[1]), agentsStep(words[2]), personsStep(words[3]), agentsStep(words[4]))
	def.Lanes = []Lane{{Key: "both"}, {Key: "first"}, {Key: "second"}, {Key: "none"}, {Key: "too"}}
	def.Steps[3].LaneKeys = []string{"both", "first", "too"}
	def.Steps[5].LaneKeys = []string{"both", "second", "too"}
	return def
}

func waitedStep(t *testing.T, err error) (string, string) {
	t.Helper()
	var waits *WaitsForPersonError
	if errors.As(err, &waits) {
		return waits.Step, waits.Error()
	}
	if err != nil {
		t.Fatal(err)
	}
	return "", ""
}

func TestPersonStepHoldsTheLane(t *testing.T) {
	for _, w := range [][5]string{
		{"střih", "zkouška", "balení", "pokladna", "odeslání"},
		{"裁断", "試着", "梱包", "会計", "発送"},
		{"z9", "a1", "m5", "k2", "b3"},
	} {
		def := laneBoard(w)
		closed := laneBoard(w)
		closed.Lanes = []Lane{{Key: "both"}, {Key: "too"}}
		optional := laneBoard(w)
		optional.Steps[3].Optional = true
		for name, tc := range map[string]struct {
			def            Definition
			at, have, want string
			visited        []string
			waits          string
		}{
			"first sorting":                          {def, w[0], "", "none", nil, ""},
			"first sorting, far on":                  {def, w[2], "", "none", nil, ""},
			"a lane the workflow no longer has":      {def, w[0], "gone", "none", nil, ""},
			"to one that keeps them":                 {def, w[0], "both", "too", nil, ""},
			"to one that adds":                       {def, w[0], "first", "both", nil, ""},
			"to the same":                            {def, w[1], "both", "both", nil, ""},
			"drops the first":                        {def, w[0], "both", "second", nil, w[1]},
			"drops the second":                       {def, w[0], "both", "first", nil, w[3]},
			"swaps one for the other":                {def, w[0], "first", "second", nil, w[1]},
			"drops one that is behind":               {def, w[2], "both", "second", nil, ""},
			"drops one ahead, past another":          {def, w[2], "both", "first", nil, w[3]},
			"past both":                              {def, w[4], "both", "none", nil, ""},
			"on it, dropped":                         {def, w[1], "both", "second", nil, w[1]},
			"on it, kept":                            {def, w[1], "both", "too", nil, ""},
			"on it, kept, a later one dropped":       {def, w[1], "both", "first", nil, w[3]},
			"on one the present lane does not take":  {def, w[1], "second", "none", nil, w[3]},
			"blocked before it":                      {def, "blocked", "both", "none", []string{w[0]}, w[1]},
			"blocked after both":                     {def, "blocked", "both", "none", []string{w[4]}, ""},
			"cleared":                                {def, w[0], "both", "", nil, w[1]},
			"cleared with nothing ahead":             {def, w[4], "both", "", nil, ""},
			"cleared where every lane keeps them":    {closed, w[0], "both", "", nil, ""},
			"an optional step is not ahead":          {optional, w[0], "first", "none", nil, ""},
			"an optional step it stands on":          {optional, w[1], "first", "none", nil, w[1]},
			"nobody's step: the fixed ones are free": {board(agentsStep(w[0])), w[0], "both", "none", nil, ""},
		} {
			store := personStepStore{visited: tc.visited, people: map[pgtype.UUID]string{testPerson: "Ọlá"}}
			issue := db.Issue{Status: tc.at, LaneKey: pgtype.Text{String: tc.have, Valid: tc.have != ""}, CreatorType: "member", CreatorID: testRobot}
			got, text := waitedStep(t, CheckLane(context.Background(), store, &tc.def, db.Project{}, issue, tc.want))
			if got != tc.waits {
				t.Errorf("%s (%s): waits for %q, want %q", name, w[0], got, tc.waits)
			}
			if got != "" && (!strings.Contains(text, "lane") || !strings.Contains(text, "Ọlá") || (tc.want != "" && !strings.Contains(text, tc.want))) {
				t.Errorf("%s: %q", name, text)
			}
		}
	}
}

func TestPersonStepHoldsTheProject(t *testing.T) {
	w := [5]string{"raccord", "essayage", "emballage", "caisse", "envoi"}
	def := laneBoard(w)
	handed := laneBoard(w)
	handed.Steps[1].Handler = Handler{Type: HandlerAgent, ID: uuidText(testRobot)}
	for name, tc := range map[string]struct {
		def      Definition
		at, lane string
		visited  []string
		waits    string
	}{
		"not begun":                           {def, "todo", "", []string{"todo"}, ""},
		"on the first step":                   {def, w[0], "", []string{"todo", w[0]}, ""},
		"back on the first step":              {def, w[0], "", []string{w[0], w[1], w[2], w[0]}, w[1]},
		"back before it":                      {def, "backlog", "", []string{w[2], "backlog"}, w[1]},
		"the first step is the one handed on": {handed, w[0], "", []string{"todo", w[0]}, w[1]},
		"on a person's step":                  {def, w[1], "", []string{w[1]}, w[1]},
		"one more ahead":                      {def, w[2], "", []string{w[2]}, w[3]},
		"none ahead on its lane":              {def, w[2], "first", []string{w[2]}, ""},
		"past all":                            {def, w[4], "", []string{w[4]}, ""},
		"blocked on the first step":           {def, "blocked", "", []string{w[0], "blocked"}, ""},
		"blocked further":                     {def, "blocked", "", []string{w[2], "blocked"}, w[3]},
		"never in the workflow":               {def, "elsewhere", "", []string{"elsewhere"}, ""},
	} {
		store := personStepStore{visited: tc.visited, people: map[pgtype.UUID]string{testPerson: "Ọlá"}}
		issue := db.Issue{Status: tc.at, LaneKey: pgtype.Text{String: tc.lane, Valid: tc.lane != ""}, CreatorType: "member", CreatorID: testRobot}
		got, text := waitedStep(t, CheckLeaving(context.Background(), store, &tc.def, db.Project{}, issue))
		if got != tc.waits {
			t.Errorf("leaving, %s: waits for %q, want %q", name, got, tc.waits)
		}
		if got != "" && !strings.Contains(text, "taken out of its project") {
			t.Errorf("leaving, %s: %q", name, text)
		}
	}
	for name, tc := range map[string]struct {
		at, lane string
		visited  []string
		waits    string
	}{
		"on the first step":                      {w[0], "", nil, ""},
		"on the person's step":                   {w[1], "", nil, ""},
		"past it, whatever it did elsewhere":     {w[2], "", []string{w[1], w[2]}, w[1]},
		"past it, on a lane without it":          {w[2], "second", nil, ""},
		"done":                                   {"done", "", []string{"done"}, w[1]},
		"blocked, never on a step known here":    {"blocked", "", []string{"blocked"}, ""},
		"blocked, a later move would be past it": {"blocked", "", []string{w[2], "blocked"}, w[1]},
		"a status nobody lists":                  {"elsewhere", "", nil, ""},
	} {
		store := personStepStore{visited: tc.visited, people: map[pgtype.UUID]string{testPerson: "Ọlá"}}
		issue := db.Issue{Status: tc.at, LaneKey: pgtype.Text{String: tc.lane, Valid: tc.lane != ""}, CreatorType: "member", CreatorID: testRobot}
		got, text := waitedStep(t, CheckEntering(context.Background(), store, &def, db.Project{}, issue, tc.at))
		if got != tc.waits {
			t.Errorf("entering, %s: waits for %q, want %q", name, got, tc.waits)
		}
		if got != "" && (!strings.Contains(text, "in that project") || !strings.Contains(text, tc.at)) {
			t.Errorf("entering, %s: %q", name, text)
		}
	}
}

// Work an agent starts past a person's step, with its pull request, has to go
// through the step like any other.
func TestPersonStepHoldsWorkAnAgentCreatedPastIt(t *testing.T) {
	w := [5]string{"raccord", "essayage", "emballage", "caisse", "envoi"}
	def := laneBoard(w)
	for name, tc := range map[string]struct {
		store   personStepStore
		creator string
		to      string
		waits   string
	}{
		"with a pull request":     {personStepStore{pullRequest: true, visited: []string{w[2]}}, "agent", w[3], w[1]},
		"without one":             {personStepStore{visited: []string{w[2]}}, "agent", w[3], ""},
		"a member's task":         {personStepStore{pullRequest: true, visited: []string{w[2]}}, "member", w[3], ""},
		"a member placed it":      {personStepStore{pullRequest: true, placed: true, visited: []string{w[2]}}, "agent", w[3], ""},
		"it was on the step":      {personStepStore{pullRequest: true, visited: []string{w[1], w[2]}}, "agent", w[3], ""},
		"started before the step": {personStepStore{pullRequest: true, visited: []string{w[0], w[2]}}, "agent", w[3], ""},
		"to the step":             {personStepStore{pullRequest: true, visited: []string{w[2]}}, "agent", w[1], ""},
		"cancelled":               {personStepStore{pullRequest: true, visited: []string{w[2]}}, "agent", "cancelled", ""},
	} {
		issue := db.Issue{Status: w[2], CreatorType: tc.creator, CreatorID: testRobot}
		if got, _ := waitedStep(t, CheckPersonSteps(context.Background(), tc.store, &def, db.Project{}, issue, tc.to)); got != tc.waits {
			t.Errorf("%s: waits for %q, want %q", name, got, tc.waits)
		}
	}
}

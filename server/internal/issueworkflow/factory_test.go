package issueworkflow

import (
	"errors"
	"strings"
	"testing"
)

func ptr[T any](v T) *T { return &v }

// A workflow with names of its own: nothing here may depend on them.
func factoryFixture(t *testing.T) Definition {
	t.Helper()
	def := Definition{Steps: []Step{
		{StatusKey: "todo", NextStatusKey: "build"},
		{StatusKey: "build", NextStatusKey: "proof"},
		{StatusKey: "proof", NextStatusKey: "ship", BackStatusKey: "build"},
		{StatusKey: "ship", BackStatusKey: "proof"},
		{StatusKey: "done"},
	}}
	err := MergeFactory(&def, Definition{}, FactoryInput{
		Lanes:          &[]Lane{{Key: "full", Name: "Full"}, {Key: "short", Name: "Short", Color: "3B82F6"}},
		Zones:          &[]Zone{{Key: "make", Name: "Make"}},
		DefaultLaneKey: ptr("full"),
	}, map[string]StepFactoryInput{
		"build": {ZoneKey: ptr("make")},
		"proof": {ZoneKey: ptr("make"), LaneKeys: &[]string{"full"}, Gate: ptr(GateChecks), MaxReturns: ptr(3)},
	}, WorkflowRefs{}, "")
	if err != nil {
		t.Fatal(err)
	}
	return def
}

func TestForLaneSkipsStepsForwardsAndBack(t *testing.T) {
	def := factoryFixture(t)
	view := def.ForLane("short", "build")
	build, _ := view.Step("build")
	ship, _ := view.Step("ship")
	if _, ok := view.Step("proof"); ok {
		t.Fatal("the short lane still lists the step it does not take")
	}
	if build.NextStatusKey != "ship" || ship.BackStatusKey != "build" {
		t.Fatalf("next = %q, back = %q", build.NextStatusKey, ship.BackStatusKey)
	}
	// The default lane takes every step, and an unsorted task follows it.
	full := def.ForLane("", "build")
	if step, _ := full.Step("build"); full.Lane != "full" || full.LaneSorted || step.NextStatusKey != "proof" {
		t.Fatalf("lane = %q, next = %q", full.Lane, step.NextStatusKey)
	}
	// A task placed on a skipped step can still leave it.
	on := def.ForLane("short", "proof")
	if step, ok := on.Step("proof"); !ok || step.NextStatusKey != "ship" {
		t.Fatalf("step = %+v, %v", step, ok)
	}
}

func TestStoredFactoryRoundTripAndOlderWrites(t *testing.T) {
	def := factoryFixture(t)
	raw, err := EncodeFactory(def)
	if err != nil {
		t.Fatal(err)
	}
	read := Definition{Steps: []Step{{StatusKey: "todo"}, {StatusKey: "build"}, {StatusKey: "proof"}, {StatusKey: "ship"}, {StatusKey: "done"}}}
	ApplyStoredFactory(&read, raw)
	if len(read.Lanes) != 2 || read.Lanes[1].Color != "#3b82f6" || read.Steps[2].MaxReturns != 3 {
		t.Fatalf("read = %+v", read)
	}

	// A client that knows none of the fields keeps them.
	next := Definition{Steps: []Step{{StatusKey: "todo"}, {StatusKey: "build"}, {StatusKey: "proof"}, {StatusKey: "done"}}}
	if err := MergeFactory(&next, read, FactoryInput{}, nil, WorkflowRefs{}, ""); err != nil {
		t.Fatal(err)
	}
	if len(next.Lanes) != 2 || next.DefaultLaneKey != "full" || next.Steps[2].Gate != GateChecks || next.Steps[1].ZoneKey != "make" {
		t.Fatalf("next = %+v", next)
	}
}

func TestStepViewIsCheckedAndKept(t *testing.T) {
	base := func() Definition {
		return Definition{Steps: []Step{{StatusKey: "todo"}, {StatusKey: "build"}, {StatusKey: "done"}}}
	}
	write := func(prev Definition, view *string) (Definition, error) {
		next := base()
		err := MergeFactory(&next, prev, FactoryInput{}, map[string]StepFactoryInput{"build": {View: view}}, WorkflowRefs{}, "")
		return next, err
	}
	for _, kind := range ViewKinds {
		next, err := write(Definition{}, ptr(kind))
		if err != nil || next.Steps[1].View != kind {
			t.Fatalf("view %q: %q, %v", kind, next.Steps[1].View, err)
		}
	}
	set, _ := write(Definition{}, ptr("criteria"))
	raw, err := EncodeFactory(set)
	if err != nil {
		t.Fatal(err)
	}
	stored := base()
	ApplyStoredFactory(&stored, raw)
	if stored.Steps[1].View != "criteria" {
		t.Fatalf("a step with only a view is not stored: %s", raw)
	}
	if next, _ := write(stored, nil); next.Steps[1].View != "criteria" {
		t.Errorf("a write without the field lost the view: %+v", next.Steps[1])
	}
	if next, _ := write(stored, ptr("")); next.Steps[1].View != "" {
		t.Errorf("an empty view must clear it, got %q", next.Steps[1].View)
	}
	var invalid *ValidationError
	if _, err := write(stored, ptr("hologram")); !errors.As(err, &invalid) {
		t.Errorf("an unknown view: err = %v", err)
	}
	// Written by a newer server: a client echoing it back must still save.
	newer := base()
	newer.Steps[1].View = "hologram"
	if next, err := write(newer, ptr("hologram")); err != nil || next.Steps[1].View != "hologram" {
		t.Errorf("stored unknown view: %q, %v", next.Steps[1].View, err)
	}
}

func TestMergeFactoryRefusesWithAReason(t *testing.T) {
	cases := map[string]struct {
		in    FactoryInput
		steps map[string]StepFactoryInput
		refs  WorkflowRefs
	}{
		"bad lane key":      {in: FactoryInput{Lanes: &[]Lane{{Key: "A B", Name: "x"}}}},
		"repeated lane":     {in: FactoryInput{Lanes: &[]Lane{{Key: "a", Name: "x"}, {Key: "a", Name: "y"}}}},
		"unknown default":   {in: FactoryInput{DefaultLaneKey: ptr("nope")}},
		"unknown step lane": {steps: map[string]StepFactoryInput{"build": {LaneKeys: &[]string{"nope"}}}},
		"unknown gate":      {steps: map[string]StepFactoryInput{"build": {Gate: ptr("magic")}}},
		"unknown view":      {steps: map[string]StepFactoryInput{"build": {View: ptr("magic")}}},
		"negative returns":  {steps: map[string]StepFactoryInput{"build": {MaxReturns: ptr(-1)}}},
		"missing child":     {steps: map[string]StepFactoryInput{"build": {ChildWorkflowID: ptr("nope")}}},
		"child loops back":  {steps: map[string]StepFactoryInput{"build": {ChildWorkflowID: ptr("b")}}, refs: WorkflowRefs{"a": nil, "b": {"c"}, "c": {"a"}}},
		"child is itself":   {steps: map[string]StepFactoryInput{"build": {ChildWorkflowID: ptr("a")}}, refs: WorkflowRefs{"a": nil}},
		"zone split in two": {in: FactoryInput{Zones: &[]Zone{{Key: "z", Name: "Z"}}}, steps: map[string]StepFactoryInput{"todo": {ZoneKey: ptr("z")}, "proof": {ZoneKey: ptr("z")}}},
		"unknown step zone": {steps: map[string]StepFactoryInput{"build": {ZoneKey: ptr("nope")}}},
	}
	for name, c := range cases {
		def := Definition{Steps: []Step{{StatusKey: "todo"}, {StatusKey: "build"}, {StatusKey: "proof"}, {StatusKey: "done"}}}
		err := MergeFactory(&def, Definition{}, c.in, c.steps, c.refs, "a")
		var invalid *ValidationError
		if !errors.As(err, &invalid) {
			t.Errorf("%s: err = %v", name, err)
		}
	}
}

func TestStepNameIsItsOwnInsideItsWorkflow(t *testing.T) {
	base := func() Definition {
		return Definition{Steps: []Step{{StatusKey: "todo"}, {StatusKey: "build"}, {StatusKey: "done"}}}
	}
	write := func(prev Definition, step StepFactoryInput) (Definition, error) {
		next := base()
		err := MergeFactory(&next, prev, FactoryInput{}, map[string]StepFactoryInput{"todo": step}, WorkflowRefs{}, "")
		return next, err
	}
	set, err := write(Definition{}, StepFactoryInput{Name: ptr("  Cutting table "), Icon: ptr("hammer")})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := EncodeFactory(set)
	if err != nil {
		t.Fatal(err)
	}
	stored := base()
	ApplyStoredFactory(&stored, raw)
	if got := stored.StepName("todo", "To do"); got != "Cutting table" || stored.Steps[0].Icon != "hammer" {
		t.Fatalf("stored = %q, %q", got, stored.Steps[0].Icon)
	}
	if stored.StepName("build", "Building") != "Building" || stored.StepName("gone", "Gone") != "Gone" {
		t.Error("a step without a name must read as its status")
	}

	// A client that knows neither field keeps both; an empty value clears.
	if kept, _ := write(stored, StepFactoryInput{}); kept.Steps[0].Name != "Cutting table" || kept.Steps[0].Icon != "hammer" {
		t.Errorf("a write without the fields lost them: %+v", kept.Steps[0])
	}
	if cleared, _ := write(stored, StepFactoryInput{Name: ptr(""), Icon: ptr("")}); !cleared.Steps[0].StepFactory.empty() {
		t.Errorf("empty values must clear: %+v", cleared.Steps[0])
	}
	for _, bad := range []StepFactoryInput{{Name: ptr(strings.Repeat("a", MaxNameRunes+1))}, {Name: ptr("two\nlines")}, {Icon: ptr("<svg>")}} {
		var invalid *ValidationError
		if _, err := write(stored, bad); !errors.As(err, &invalid) {
			t.Errorf("%+v: err = %v", bad, err)
		}
	}

	// The brief calls the step what its workflow does, with the key commands take.
	brief := Brief(BriefInput{Workflow: stored, StatusKey: "build", IssueIdentifier: "ABC-1", StatusName: func(string) string { return "" }})
	if !strings.Contains(brief, "`todo` Cutting table") {
		t.Errorf("brief = %s", brief)
	}
}

func TestLaneLetter(t *testing.T) {
	merge := func(letter string) ([]Lane, error) {
		return mergeLanes(nil, &[]Lane{{Key: "full", Name: "Full", Letter: letter}})
	}
	if lanes, err := merge(" É2 "); err != nil || lanes[0].Letter != "É2" {
		t.Errorf("lanes = %+v, %v", lanes, err)
	}
	if _, err := merge("ABC"); err == nil {
		t.Error("three characters must be refused")
	}
}

func TestLaneNote(t *testing.T) {
	merge := func(note string) ([]Lane, error) {
		return mergeLanes(nil, &[]Lane{{Key: "full", Name: "Full", Rule: "for agents", Note: note}})
	}
	if lanes, err := merge(" for people "); err != nil || lanes[0].Note != "for people" || lanes[0].Rule != "for agents" {
		t.Errorf("lanes = %+v, %v", lanes, err)
	}
	if _, err := merge(strings.Repeat("a", MaxLaneRuleRunes+1)); err == nil {
		t.Error("a note longer than a rule must be refused")
	}
}

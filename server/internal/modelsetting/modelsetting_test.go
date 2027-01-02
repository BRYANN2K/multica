package modelsetting

import (
	"reflect"
	"strings"
	"testing"
	"time"
)

func row(provider, model string) Row { return Row{Provider: provider, Model: model} }

func setting(model string) *Setting { return &Setting{Row: row("tool-a", model)} }

// Every combination of the four levels being set or not.
func TestClosestLevelWinsInEveryCombination(t *testing.T) {
	for mask := range 16 {
		var l Levels
		want, source := "", SourceAgent
		// From the least precise, so the most precise one set is kept last.
		levels := []struct {
			name   string
			assign func(*Setting)
		}{
			{SourceStep, func(s *Setting) { l.Step = s }},
			{SourceLane, func(s *Setting) { l.Lane = s }},
			{SourceTask, func(s *Setting) { l.Task = s }},
			{SourceRun, func(s *Setting) { l.Run = s }},
		}
		for i, level := range levels {
			if mask&(1<<i) != 0 {
				level.assign(setting(level.name))
				want, source = level.name, level.name
			}
		}
		got, gotSource := Closest(l)
		if gotSource != source || (got == nil) != (want == "") || (got != nil && got.Model != want) {
			t.Errorf("mask %04b: got %v from %s, want %q from %s", mask, got, gotSource, want, source)
		}
	}
}

func TestClosestTakesALevelAsAWhole(t *testing.T) {
	lane := &Setting{Row: row("tool-a", "small"), OnExhausted: AskPerson}
	step := &Setting{Row: Row{Provider: "tool-b", Model: "large", ThinkingLevel: "high"}, Fallbacks: []Row{row("tool-c", "x")}, OnExhausted: WaitForPlan}
	got, _ := Closest(Levels{Lane: lane, Step: step})
	if !reflect.DeepEqual(got, lane) {
		t.Fatalf("got %+v, want the lane's setting untouched", got)
	}
	// An empty entry says nothing.
	if _, source := Closest(Levels{Task: &Setting{}, Step: step}); source != SourceStep {
		t.Fatalf("source = %s, want step", source)
	}
}

func TestRows(t *testing.T) {
	agent, backup := row("tool-a", "own"), row("tool-b", "spare")
	chosen := &Setting{Row: row("tool-c", "one"), Fallbacks: []Row{row("tool-b", "spare")}}
	for _, tc := range []struct {
		name string
		end  string
		in   *Setting
		want []Row
	}{
		{"no setting is the agent's own", "", nil, []Row{agent, backup}},
		{"a setting replaces the agent's list", WaitForPlan, chosen, []Row{chosen.Row, backup}},
		{"ask keeps to the setting", AskPerson, chosen, []Row{chosen.Row, backup}},
		{"the agent's own comes after, without repeats", UseAgent, chosen, []Row{chosen.Row, backup, agent}},
	} {
		in := tc.in
		if in != nil {
			copied := *in
			copied.OnExhausted = tc.end
			in = &copied
		}
		if got := Rows(in, agent, []Row{backup}); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestCheckWithAnother(t *testing.T) {
	writer := row("tool-a", "large-20260101")
	rows := []Row{row("tool-a", "large"), row("tool-b", "other"), row("tool-a", "small"), row("tool-c", "third")}
	installed := func(p string) bool { return p != "tool-b" }
	got, ok := CheckWithAnother(rows, writer, installed)
	want := []Row{rows[2], rows[3], rows[0], rows[1]}
	if !ok || !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v %v, want %v", got, ok, want)
	}
	// Nothing differs: run as set, and say so.
	only := []Row{row("tool-a", "large"), row("tool-a", "")}
	got, ok = CheckWithAnother(only, writer, installed)
	if ok || !reflect.DeepEqual(got, only) {
		t.Fatalf("got %v %v, want the rows as set", got, ok)
	}
}

func TestValidate(t *testing.T) {
	known := func(_, level string) bool { return level == "high" }
	got, err := Validate(Setting{Row: Row{Provider: " Tool-A ", Model: " m ", ThinkingLevel: "high"}}, known)
	if err != nil || got.Provider != "tool-a" || got.Model != "m" || got.OnExhausted != WaitForPlan {
		t.Fatalf("got %+v %v", got, err)
	}
	for name, bad := range map[string]Setting{
		"no provider":         {Row: Row{Model: "m"}},
		"unknown effort":      {Row: Row{Provider: "tool-a", Model: "m", ThinkingLevel: "extreme"}},
		"unknown end":         {Row: row("tool-a", "m"), OnExhausted: "never"},
		"backup without tool": {Row: row("tool-a", "m"), Fallbacks: []Row{{Model: "x"}}},
		"too many backups":    {Row: row("tool-a", "m"), Fallbacks: make([]Row, MaxFallbacks+1)},
		"long model":          {Row: row("tool-a", strings.Repeat("m", 201))},
	} {
		if _, err := Validate(bad, known); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestWaitUntil(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	later, past, far := now.Add(time.Hour), now.Add(-time.Minute), now.Add(90*24*time.Hour)
	if got, ok := WaitUntil(&later, 0, now); !ok || !got.Equal(later) {
		t.Fatalf("got %v %v", got, ok)
	}
	for name, ok := range map[string]bool{
		"no time said": second(WaitUntil(nil, 0, now)),
		"already past": second(WaitUntil(&past, 0, now)),
		"too far":      second(WaitUntil(&far, 0, now)),
		"too often":    second(WaitUntil(&later, MaxWaits, now)),
	} {
		if ok {
			t.Errorf("%s: waits", name)
		}
	}
}

func second(_ time.Time, ok bool) bool { return ok }

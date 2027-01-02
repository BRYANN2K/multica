// Package modelsetting is which model a run works with: one setting, the same
// shape at every level it can be set (a task, a step in one lane, a step, and
// an automation for its own run), and the rules that turn it into the rows the
// daemon tries in order. The agent's own model and backups are the last level.
package modelsetting

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/multica-ai/multica/server/pkg/protocol"
)

// What a run does when none of its rows can run.
const (
	// WaitForPlan keeps the run queued until the plan comes back.
	WaitForPlan = "wait"
	// AskPerson holds the task for a person.
	AskPerson = "ask"
	// UseAgent goes on with the agent's own model and backups.
	UseAgent = "agent"
)

// MaxFallbacks bounds the backup list, as the daemon's does.
const MaxFallbacks = 8

const (
	maxProviderLength = 64
	maxModelLength    = 200
)

// Row is one tool, model and effort, as the daemon receives it.
type Row = protocol.ModelRow

// Setting is the one shape a model choice is stored in.
type Setting struct {
	Row
	// Fallbacks are tried in order when a row cannot run.
	Fallbacks []Row `json:"fallbacks,omitempty"`
	// OnExhausted is WaitForPlan, AskPerson or UseAgent.
	OnExhausted string `json:"on_exhausted,omitempty"`
}

// A run waiting for a plan waits at most this many times in a row, and never
// longer than a plan's longest window.
const (
	MaxWaits     = 12
	maxWaitAhead = 35 * 24 * time.Hour
)

// WaitUntil is when a run that found no model should be tried again: the time
// the plan comes back. ok is false when there is nothing to wait for (no time
// said, or one already past) or it has waited too often: a person is asked
// instead, so that no run goes round and round.
func WaitUntil(until *time.Time, waits int, now time.Time) (time.Time, bool) {
	if until == nil || waits >= MaxWaits || !until.After(now.Add(30*time.Second)) || until.After(now.Add(maxWaitAhead)) {
		return time.Time{}, false
	}
	return *until, true
}

// IsZero reports no choice at all, which a write uses to clear one.
func (s *Setting) IsZero() bool { return s == nil || strings.TrimSpace(s.Provider) == "" }

// Validate checks and tidies a setting a client wrote. thinkingKnown reports
// whether a provider takes an effort value.
func Validate(s Setting, thinkingKnown func(provider, level string) bool) (Setting, error) {
	row := func(r Row) (Row, error) {
		r.Provider = strings.ToLower(strings.TrimSpace(r.Provider))
		r.Model, r.ThinkingLevel = strings.TrimSpace(r.Model), strings.TrimSpace(r.ThinkingLevel)
		switch {
		case r.Provider == "" || len(r.Provider) > maxProviderLength:
			return Row{}, errors.New("every model needs a provider")
		case len(r.Model) > maxModelLength:
			return Row{}, errors.New("model is too long")
		case r.ThinkingLevel != "" && thinkingKnown != nil && !thinkingKnown(r.Provider, r.ThinkingLevel):
			return Row{}, fmt.Errorf("%q is not an effort level of %q", r.ThinkingLevel, r.Provider)
		}
		return r, nil
	}
	main, err := row(s.Row)
	if err != nil {
		return Setting{}, err
	}
	out := Setting{Row: main, OnExhausted: s.OnExhausted}
	if len(s.Fallbacks) > MaxFallbacks {
		return Setting{}, fmt.Errorf("at most %d backup models", MaxFallbacks)
	}
	for _, f := range s.Fallbacks {
		clean, err := row(f)
		if err != nil {
			return Setting{}, err
		}
		out.Fallbacks = append(out.Fallbacks, clean)
	}
	switch out.OnExhausted {
	case "":
		out.OnExhausted = WaitForPlan
	case WaitForPlan, AskPerson, UseAgent:
	default:
		return Setting{}, fmt.Errorf("unknown on_exhausted %q", out.OnExhausted)
	}
	return out, nil
}

// The levels a setting comes from.
const (
	SourceRun   = "run"
	SourceTask  = "task"
	SourceLane  = "lane"
	SourceStep  = "step"
	SourceAgent = "agent"
)

// Levels is what each level says about one run; nil says nothing.
type Levels struct {
	// Run is a setting the run carries itself, such as an automation's.
	Run  *Setting
	Task *Setting
	Lane *Setting
	Step *Setting
}

// Closest is the most precise level that says something. Its setting is taken
// as a whole: fields are never mixed between levels.
func Closest(l Levels) (*Setting, string) {
	for _, level := range []struct {
		setting *Setting
		source  string
	}{{l.Run, SourceRun}, {l.Task, SourceTask}, {l.Lane, SourceLane}, {l.Step, SourceStep}} {
		if !level.setting.IsZero() {
			return level.setting, level.source
		}
	}
	return nil, SourceAgent
}

// Rows is the order a run tries models in. Without a setting it is the agent's
// own model and backups.
func Rows(setting *Setting, agent Row, agentBackups []Row) []Row {
	own := append([]Row{agent}, agentBackups...)
	if setting.IsZero() {
		return dedupe(own)
	}
	rows := append([]Row{setting.Row}, setting.Fallbacks...)
	if setting.OnExhausted == UseAgent {
		rows = append(rows, own...)
	}
	return dedupe(rows)
}

func dedupe(rows []Row) []Row {
	seen := map[Row]bool{}
	out := rows[:0:0]
	for _, r := range rows {
		if !seen[r] {
			seen[r] = true
			out = append(out, r)
		}
	}
	return out
}

// A release date or a context marker does not make another model of it.
var modelSuffix = regexp.MustCompile(`(-\d{8}|\[[^\]]*\])+$`)

func modelName(model string) string {
	return modelSuffix.ReplaceAllString(strings.ToLower(strings.TrimSpace(model)), "")
}

// Same reports two rows that are, or may be, the same model: the same tool with
// the same model, or a model left to the tool's default, which cannot be told
// apart.
func Same(a, b Row) bool {
	if !strings.EqualFold(a.Provider, b.Provider) {
		return false
	}
	x, y := modelName(a.Model), modelName(b.Model)
	return x == "" || y == "" || x == y
}

// CheckWithAnother puts first the models that differ from writer, the one that
// wrote the code, keeping their order; the others stay behind them. installed
// reports the tools of the agent's machine: a row of another cannot be the one
// that checks. ok is false when no row differs, and rows are then as given.
func CheckWithAnother(rows []Row, writer Row, installed func(provider string) bool) (out []Row, ok bool) {
	var differ, rest []Row
	for _, r := range rows {
		if !Same(r, writer) && (installed == nil || installed(r.Provider)) {
			differ = append(differ, r)
		} else {
			rest = append(rest, r)
		}
	}
	if len(differ) == 0 {
		return rows, false
	}
	return append(differ, rest...), true
}

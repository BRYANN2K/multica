package daemon

import (
	"strings"
	"sync"
	"time"

	"github.com/multica-ai/multica/server/pkg/agent"
)

// modelLimit is one exhausted quota window. family is empty when the window
// covers the whole account, or names the model family it is limited to.
type modelLimit struct {
	until  time.Time
	family string
}

// modelLimits remembers which tools on this machine are out of quota, from the
// limits their CLIs already report. It is only a memory: nothing here calls a
// provider, and a daemon restart forgets it until the next report.
type modelLimits struct {
	mu     sync.Mutex
	byTool map[string][]modelLimit
}

// observe replaces what is known about a tool's account with its newest report.
func (l *modelLimits) observe(provider string, snap agent.RateLimitSnapshot) {
	var limits []modelLimit
	paysBeyondPlan := snap.Credits != nil && (snap.Credits.HasCredits || snap.Credits.Unlimited)
	for _, w := range snap.Windows {
		// A labelled window is a provider-specific bucket this cannot match to
		// a model, and one without a reset time cannot expire.
		if w.Label != "" || w.ResetsAt == nil || paysBeyondPlan {
			continue
		}
		full := w.Status == agent.RateLimitStatusRejected
		if !full && w.Status == "" && w.UsedPercent != nil && *w.UsedPercent >= 100 {
			// A provider verdict that still allows work outranks the counter.
			full = snap.Status == "" || snap.Status == agent.RateLimitStatusRejected
		}
		if !full {
			continue
		}
		limit := modelLimit{until: *w.ResetsAt}
		switch w.Kind {
		case agent.RateLimitWindowWeeklyOpus:
			limit.family = "opus"
		case agent.RateLimitWindowWeeklySonnet:
			limit.family = "sonnet"
		}
		limits = append(limits, limit)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.byTool == nil {
		l.byTool = make(map[string][]modelLimit)
	}
	l.byTool[provider] = limits
}

func (m modelLimit) covers(row modelRow) bool {
	return m.family == "" || strings.Contains(strings.ToLower(row.Model), m.family)
}

// blockedUntil returns when the row can work again, or zero when nothing says
// it is blocked.
func (l *modelLimits) blockedUntil(row modelRow, now time.Time) time.Time {
	l.mu.Lock()
	defer l.mu.Unlock()
	var until time.Time
	for _, m := range l.byTool[row.Provider] {
		if m.covers(row) && m.until.After(now) && m.until.After(until) {
			until = m.until
		}
	}
	return until
}

// succeeded forgets the limits a finished run just proved wrong.
func (l *modelLimits) succeeded(row modelRow) {
	l.mu.Lock()
	defer l.mu.Unlock()
	kept := l.byTool[row.Provider][:0]
	for _, m := range l.byTool[row.Provider] {
		if !m.covers(row) {
			kept = append(kept, m)
		}
	}
	if l.byTool != nil {
		l.byTool[row.Provider] = kept
	}
}

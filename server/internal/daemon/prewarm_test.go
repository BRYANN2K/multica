package daemon

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/pkg/agent"
)

func TestPrewarmerPreparesOnlyBetweenTurns(t *testing.T) {
	var got agent.ExecOptions
	var ttl time.Duration
	release := make(chan struct{})
	entered := make(chan struct{}, 4)
	p := &prewarmer{start: func(_ context.Context, _ agent.Backend, opts agent.ExecOptions, d time.Duration) error {
		got, ttl = opts, d
		entered <- struct{}{}
		<-release
		return nil
	}}

	if ok, _ := p.prepare(t.Context(), "chat", time.Minute); ok {
		t.Fatal("prepared a conversation that never ran here")
	}

	end := p.beginTurn(t.Context(), "chat")
	p.remember("chat", "claude", nil, agent.ExecOptions{ResumeForkAt: "x", McpLoginNotice: func(string) string { return "" }}, "sess-2", nil)
	if ok, _ := p.prepare(t.Context(), "chat", time.Minute); ok {
		t.Fatal("prepared during a turn")
	}
	end()

	go p.prepare(t.Context(), "chat", time.Hour)
	<-entered
	if got.ResumeSessionID != "sess-2" || got.ResumeForkAt != "" || got.McpLoginNotice != nil || ttl != prewarmMaxTTL {
		t.Fatalf("opts = %+v, ttl = %v", got, ttl)
	}

	// The next turn waits for the process being started, then forgets the recipe.
	began := make(chan struct{})
	go func() {
		defer p.beginTurn(t.Context(), "chat")()
		close(began)
	}()
	select {
	case <-began:
		t.Fatal("the turn did not wait for the preparation")
	case <-time.After(20 * time.Millisecond):
	}
	close(release)
	<-began
	if ok, _ := p.prepare(t.Context(), "chat", time.Minute); ok {
		t.Fatal("kept the recipe of a turn that left none")
	}
}

func TestPrewarmerForgetsTheOldest(t *testing.T) {
	p := &prewarmer{}
	for i := range prewarmRecipeLimit + 3 {
		p.remember(fmt.Sprint(i), "codex", nil, agent.ExecOptions{}, "s", nil)
	}
	if len(p.recipes) != prewarmRecipeLimit {
		t.Fatalf("recipes = %d", len(p.recipes))
	}
	p.remember("other", "opencode", nil, agent.ExecOptions{}, "s", nil)
	if _, ok := p.recipes["other"]; ok {
		t.Fatal("remembered a provider that cannot be prepared")
	}
}

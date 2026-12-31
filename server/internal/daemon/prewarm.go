package daemon

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/multica-ai/multica/server/pkg/agent"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// Preparing an agent ahead of a message. When a person starts to write in a
// conversation whose last turn ran here, the daemon can start the provider's
// process again, resume the session and let it wait in the warm pool: the next
// turn then skips the launch. No prompt is sent, so no model quota is spent.
// Only what a finished turn on this machine left behind can be prepared, and
// only when a client asks, which it does under a setting that is off by
// default.

const (
	prewarmMinTTL = 30 * time.Second
	prewarmMaxTTL = 15 * time.Minute
	// prewarmRecipeLimit bounds how many conversations are remembered.
	prewarmRecipeLimit = 32
	prewarmTimeout     = time.Minute
)

type prewarmRecipe struct {
	provider string
	backend  agent.Backend
	opts     agent.ExecOptions
	used     time.Time
}

// prewarmer remembers how each conversation's last turn was launched. Its zero
// value is ready to use.
type prewarmer struct {
	mu      sync.Mutex
	recipes map[string]prewarmRecipe
	turns   map[string]int
	// inflight is closed when the preparation of a conversation ends.
	inflight map[string]chan struct{}
	// start replaces agent.Prepare in tests.
	start func(context.Context, agent.Backend, agent.ExecOptions, time.Duration) error
}

// beginTurn marks a turn of the conversation as running and returns the
// function that ends it. While it runs nothing is prepared, and the recipe of
// the previous turn is forgotten: a turn that fails must not leave a way to
// revive a session that is behind the conversation.
func (p *prewarmer) beginTurn(ctx context.Context, conversation string) (end func()) {
	p.mu.Lock()
	if p.turns == nil {
		p.turns = map[string]int{}
	}
	p.turns[conversation]++
	delete(p.recipes, conversation)
	wait := p.inflight[conversation]
	p.mu.Unlock()
	if wait != nil {
		select {
		case <-wait:
		case <-ctx.Done():
		}
	}
	return func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.turns[conversation]--; p.turns[conversation] <= 0 {
			delete(p.turns, conversation)
		}
	}
}

// remember keeps what is needed to start the session's process again. The
// options lose everything that belonged to the finished turn.
func (p *prewarmer) remember(conversation, provider string, backend agent.Backend, opts agent.ExecOptions, sessionID string,
	mcp func(bool) (*agent.SessionMCPBinding, error)) {
	if !agent.SupportsWarmPool(provider) || sessionID == "" {
		return
	}
	opts.ResumeSessionID = sessionID
	opts.ResumeForkAt = ""
	opts.ResumeExpected = true
	opts.ResumeContinuityNotice = ""
	opts.SkillInvocation = nil
	opts.OnRateLimits = nil
	opts.McpLoginNotice = nil
	opts.PrepareSessionMCP = mcp

	p.mu.Lock()
	defer p.mu.Unlock()
	if p.recipes == nil {
		p.recipes = map[string]prewarmRecipe{}
	}
	if _, ok := p.recipes[conversation]; !ok && len(p.recipes) >= prewarmRecipeLimit {
		var oldest string
		for id, recipe := range p.recipes {
			if oldest == "" || recipe.used.Before(p.recipes[oldest].used) {
				oldest = id
			}
		}
		delete(p.recipes, oldest)
	}
	p.recipes[conversation] = prewarmRecipe{provider: provider, backend: backend, opts: opts, used: time.Now()}
}

// prepare starts the conversation's process, or keeps the waiting one longer.
// It reports whether there was something to do.
func (p *prewarmer) prepare(ctx context.Context, conversation string, ttl time.Duration) (bool, error) {
	ttl = min(max(ttl, prewarmMinTTL), prewarmMaxTTL)
	p.mu.Lock()
	recipe, ok := p.recipes[conversation]
	if !ok || p.turns[conversation] > 0 || p.inflight[conversation] != nil {
		p.mu.Unlock()
		return false, nil
	}
	done := make(chan struct{})
	if p.inflight == nil {
		p.inflight = map[string]chan struct{}{}
	}
	p.inflight[conversation] = done
	start := p.start
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		delete(p.inflight, conversation)
		p.mu.Unlock()
		close(done)
	}()

	if start == nil {
		start = agent.Prepare
	}
	ctx, cancel := context.WithTimeout(ctx, prewarmTimeout)
	defer cancel()
	return true, start(ctx, recipe.backend, recipe.opts, ttl)
}

// prewarmSessionMCP gives a process started ahead its own slot of the session
// MCP proxy. No turn is bound to it: the turn that takes the process binds the
// slot, like that of any waiting process.
func prewarmSessionMCP(proxy *daemonSessionMCPProxy, provider string,
	build func(proxyAddr, slotToken string) (json.RawMessage, map[string]sessionMCPRoute, error),
) func(bool) (*agent.SessionMCPBinding, error) {
	return func(warmHit bool) (*agent.SessionMCPBinding, error) {
		if warmHit || proxy == nil || build == nil {
			return nil, errors.New("session MCP proxy: nothing to prepare")
		}
		addr, token, err := proxy.AcquireFreshSlot()
		if err != nil {
			return nil, err
		}
		cfg, _, err := build(addr, token)
		if err != nil {
			proxy.ReleaseSlot(token)
			return nil, err
		}
		return &agent.SessionMCPBinding{
			McpConfig: cfg,
			Finish: func(parked bool, sessionID string) {
				if parked && sessionID != "" {
					proxy.AttachParkedSession(token, provider, sessionID)
				} else {
					proxy.ReleaseSlot(token)
				}
			},
		}, nil
	}
}

func (d *Daemon) handlePrewarm(payload protocol.PrewarmPayload) {
	started := time.Now()
	ok, err := d.prewarm.prepare(d.daemonLifecycleCtx(), payload.ChatSessionID, time.Duration(payload.IdleSeconds)*time.Second)
	switch {
	case err != nil:
		d.logger.Info("prewarm failed", "chat_session_id", payload.ChatSessionID, "error", err)
	case ok:
		d.logger.Info("prewarm ready", "chat_session_id", payload.ChatSessionID, "elapsed_ms", time.Since(started).Milliseconds())
	}
}

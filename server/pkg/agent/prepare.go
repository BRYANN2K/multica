package agent

import (
	"context"
	"errors"
	"fmt"
	"time"
)

// Preparing a session starts the provider's process for a conversation before
// its next message exists: the CLI loads, connects its MCP servers and resumes
// the session, then waits. No prompt is written, so no model call is made.
// The process sits in the warm pool until a turn takes it or its time is up.

// ErrPrepareUnsupported means the backend cannot start a process ahead.
var ErrPrepareUnsupported = errors.New("agent: this backend cannot prepare a session")

// Prepare parks a process for opts.ResumeSessionID for ttl. A process already
// parked for it is kept that long instead.
func Prepare(ctx context.Context, backend Backend, opts ExecOptions, ttl time.Duration) error {
	var provider string
	var pool *WarmSessionPool
	switch b := backend.(type) {
	case *claudeBackend:
		provider, pool = "claude", b.cfg.WarmPool
	case *codexBackend:
		provider, pool = "codex", b.cfg.WarmPool
	default:
		return ErrPrepareUnsupported
	}
	sessionID := opts.warmSessionID()
	if pool == nil || sessionID == "" || ttl <= 0 {
		return ErrPrepareUnsupported
	}
	if pool.Touch(provider, sessionID, ttl) {
		return nil
	}
	opts.prepareOnly, opts.warmIdleTTL = true, ttl
	session, err := backend.Execute(ctx, "", opts)
	if err != nil {
		return err
	}
	go func() {
		for range session.Messages {
		}
	}()
	select {
	case result := <-session.Result:
		if result.Status != "completed" {
			return fmt.Errorf("prepare %s session: %s", provider, result.Error)
		}
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

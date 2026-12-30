package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Mistral Vibe is driven through `vibe-acp`, its ACP entry point, which takes
// no subcommand. The `vibe` executable is the interactive TUI and is never used,
// so an unrelated `vibe` on PATH does not read as an installed runtime.
const vibeExecutable = "vibe-acp"

// `--setup` starts an interactive sign-in; the other two exit before serving.
var vibeBlockedArgs = map[string]blockedArgMode{
	"--setup":   blockedStandalone,
	"--version": blockedStandalone,
	"-v":        blockedStandalone,
	"--help":    blockedStandalone,
	"-h":        blockedStandalone,
}

// Vibe's ACP error codes (vibe/acp/exceptions.py).
const (
	vibeErrUnauthenticated      = -32000
	vibeErrSessionNotFound      = -32002
	vibeErrRateOrUsageLimit     = -31001
	vibeErrContextTooLong       = -31004
	vibeErrModelRequiresUpgrade = -31012
)

// VibeContextDir is the folder under a task workdir that the daemon fills for
// Vibe. Vibe reads project skills only from folders the person has trusted,
// but loads them from any extra session directory without recording trust.
func VibeContextDir(workDir string) string {
	return filepath.Join(workDir, ".multica", "vibe")
}

// vibeContextRoots returns the extra session directory to announce. Vibe also
// runs hooks found under such a directory, so anything besides `.vibe/skills`
// (a file committed to the repository, say) keeps the whole folder out.
func vibeContextRoots(workDir string) []string {
	dir := VibeContextDir(workDir)
	for _, level := range []struct{ path, only string }{
		{dir, ".vibe"},
		{filepath.Join(dir, ".vibe"), "skills"},
	} {
		entries, err := os.ReadDir(level.path)
		if err != nil || len(entries) != 1 || entries[0].Name() != level.only || !entries[0].IsDir() {
			return nil
		}
	}
	return []string{dir}
}

// vibeBackend implements Backend over the standard ACP JSON-RPC transport.
type vibeBackend struct {
	cfg Config
}

func (b *vibeBackend) Execute(ctx context.Context, prompt string, opts ExecOptions) (*Session, error) {
	execPath := b.cfg.ExecutablePath
	if execPath == "" {
		execPath = vibeExecutable
	}
	if _, err := exec.LookPath(execPath); err != nil {
		return nil, fmt.Errorf("vibe executable not found at %q: %w", execPath, err)
	}
	cwd := opts.Cwd
	if cwd == "" {
		cwd = "."
	}
	cwd, err := filepath.Abs(cwd)
	if err != nil {
		return nil, fmt.Errorf("vibe working directory: %w", err)
	}
	mcpServers, err := buildACPMcpServers(opts.McpConfig, b.cfg.Logger)
	if err != nil {
		return nil, fmt.Errorf("vibe: invalid mcp_config: %w", err)
	}

	timeout := opts.Timeout
	runCtx, cancel := runContext(ctx, timeout)

	args := append(filterCustomArgs(opts.ExtraArgs, vibeBlockedArgs, b.cfg.Logger),
		filterCustomArgs(opts.CustomArgs, vibeBlockedArgs, b.cfg.Logger)...)
	cmd := b.cfg.commandAt(execPath).exec(runCtx, args...)
	hideAgentWindow(cmd)
	cmd.WaitDelay = acpVibeDrainGrace
	b.cfg.logAgentCommand(cmd, newAgentCommandLogArgs(args))
	cmd.Dir = cwd
	cmd.Env = buildEnv(b.cfg.Env)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return nil, fmt.Errorf("vibe stdout pipe: %w", err)
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		return nil, fmt.Errorf("vibe stdin pipe: %w", err)
	}
	providerErr := newACPProviderErrorSniffer("vibe")
	stderr, err := cmd.StderrPipe()
	if err != nil {
		cancel()
		return nil, fmt.Errorf("vibe stderr pipe: %w", err)
	}
	if err := startOwnedProcessTree(cmd, b.cfg.Logger); err != nil {
		cancel()
		return nil, fmt.Errorf("start vibe: %w", err)
	}

	stderrSink := io.MultiWriter(newLogWriter(b.cfg.Logger, "[vibe:stderr] "), providerErr)
	stderrDone := make(chan struct{})
	go func() {
		defer close(stderrDone)
		_, _ = io.Copy(stderrSink, stderr)
	}()

	b.cfg.Logger.Info("vibe acp started", "pid", cmd.Process.Pid, "cwd", cwd)

	msgCh := make(chan Message, 256)
	resCh := make(chan Result, 1)

	var deliverable acpDeliverableTracker
	var streamingCurrentTurn atomic.Bool
	activity := make(chan struct{}, 1)
	promptDone := make(chan hermesPromptResult, 1)

	c := &hermesClient{
		cfg:          b.cfg,
		stdin:        stdin,
		pending:      make(map[int]*pendingRPC),
		pendingTools: make(map[string]*pendingToolCall),
		toolName:     vibeToolName,
		acceptNotification: func(string) bool {
			return streamingCurrentTurn.Load()
		},
		onActivity: func() {
			select {
			case activity <- struct{}{}:
			default:
			}
		},
		onMessage: func(msg Message) {
			if !streamingCurrentTurn.Load() {
				return
			}
			deliverable.observe(msg)
			trySend(msgCh, msg)
		},
		onPromptDone: func(result hermesPromptResult) {
			if !streamingCurrentTurn.Load() {
				return
			}
			select {
			case promptDone <- result:
			default:
			}
		},
	}

	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		scanner := newAgentStreamScanner(stdout)
		for scanner.Scan() {
			if line := strings.TrimSpace(scanner.Text()); line != "" {
				c.handleLine(line)
			}
		}
		c.closeAllPending(fmt.Errorf("vibe process exited"))
	}()

	var stopOnce sync.Once
	stop := func() {
		stopOnce.Do(func() {
			_ = stdin.Close()
			// Cancel before Wait: the child may ignore EOF.
			cancel()
			_ = waitOwnedProcessLeader(cmd)
			<-readerDone
			<-stderrDone
			releaseProcessGroup(cmd)
		})
	}

	go func() {
		defer close(msgCh)
		defer close(resCh)
		defer stop()

		startTime := time.Now()
		fail := func(stage string, err error, sessionID string) {
			status, text, rejected := classifyACPResumeFailure(runCtx, "vibe", stage, vibeError(err), timeout, b.cfg.Logger)
			// Only the two session-opening calls can reject the recorded id.
			rejected = rejected && stage == "session/load"
			resCh <- Result{Status: status, Error: text, SessionID: sessionID, ResumeRejected: rejected, DurationMs: time.Since(startTime).Milliseconds()}
		}

		initResult, err := c.request(runCtx, "initialize", map[string]any{
			"protocolVersion":    1,
			"clientInfo":         map[string]any{"name": "multica-agent-sdk", "version": "0.2.0"},
			"clientCapabilities": map[string]any{},
		})
		if err != nil {
			fail("initialize", err, "")
			return
		}
		var mcpDropNotice string
		mcpServers, mcpDropNotice = filterACPMcpServersForTurn(mcpServers, extractACPMcpCapabilities(initResult), "vibe", b.cfg)

		sessionParams := map[string]any{"cwd": cwd, "mcpServers": mcpServers}
		if roots := vibeContextRoots(cwd); roots != nil {
			sessionParams["additionalDirectories"] = roots
		}

		var sessionID string
		var sessionState json.RawMessage
		if opts.ResumeSessionID != "" {
			if !devinLoadSessionSupported(initResult) {
				status, text, _ := classifyACPResumeFailure(runCtx, "vibe", "session/load", errors.New("runtime does not support session loading"), timeout, b.cfg.Logger)
				resCh <- Result{Status: status, Error: text, ResumeRejected: runCtx.Err() == nil, DurationMs: time.Since(startTime).Milliseconds()}
				return
			}
			sessionParams["sessionId"] = opts.ResumeSessionID
			result, err := c.request(runCtx, "session/load", sessionParams)
			if err != nil {
				fail("session/load", err, "")
				return
			}
			sessionID, _ = resolveResumedSessionID(opts.ResumeSessionID, result)
			sessionState = result
		} else {
			result, err := c.request(runCtx, "session/new", sessionParams)
			if err != nil {
				fail("session/new", err, "")
				return
			}
			if sessionID = extractACPSessionID(result); sessionID == "" {
				resCh <- Result{Status: "failed", Error: "vibe session/new returned no session ID", DurationMs: time.Since(startTime).Milliseconds()}
				return
			}
			sessionState = result
		}
		c.sessionID = sessionID

		effectiveModel, _ := acpConfigOptionCurrentValue(sessionState, "model")
		if model := strings.TrimSpace(opts.Model); model != "" {
			switched, err := c.request(runCtx, "session/set_config_option", map[string]any{
				"sessionId": sessionID, "configId": "model", "value": model,
			})
			if err != nil {
				kept := sessionID
				if setupFailureWithholdsSessionID(opts) {
					kept = ""
				}
				fail("model selection", err, kept)
				return
			}
			effectiveModel = model
			// Levels are per model, so read them from the state after the switch.
			if hasACPConfigOptions(switched) {
				sessionState = switched
				if current, ok := acpConfigOptionCurrentValue(switched, "model"); ok {
					effectiveModel = current
				}
			}
		}
		applyACPEffortOption(runCtx, c.request, "vibe", b.cfg.Logger, sessionID, sessionState, opts.ThinkingLevel, true)

		// Nobody is there to approve tool calls. Session-only: the saved
		// default is untouched. A permission request still gets an answer if
		// this is refused.
		if mode, ok := acpConfigOptionCurrentValue(sessionState, "mode"); ok && mode != "auto-approve" {
			if _, err := c.request(runCtx, "session/set_config_option", map[string]any{
				"sessionId": sessionID, "configId": "mode", "value": "auto-approve",
			}); err != nil {
				b.cfg.Logger.Warn("vibe did not accept auto-approve mode", "error", err)
			}
		}

		// Pinned only once setup succeeded, so a never-prompted session cannot
		// leave a dead resume pointer behind.
		trySend(msgCh, Message{Type: MessageStatus, Status: "running", SessionID: sessionID})

		userText := prompt
		if opts.SystemPrompt != "" {
			userText = opts.SystemPrompt + "\n\n---\n\n" + prompt
		}

		finalStatus, finalError := "completed", ""
		var promptStopReason string
		var resumeRejected bool
		streamingCurrentTurn.Store(true)
		_, err = c.request(runCtx, "session/prompt", map[string]any{
			"sessionId": sessionID,
			"prompt":    []map[string]any{{"type": "text", "text": userText + mcpDropNotice}},
		})
		if err != nil {
			switch {
			case runCtx.Err() == context.DeadlineExceeded:
				finalStatus, finalError = "timeout", fmt.Sprintf("vibe timed out after %s", timeout)
			case runCtx.Err() == context.Canceled:
				finalStatus, finalError = "aborted", "execution cancelled"
			default:
				finalStatus, finalError = "failed", fmt.Sprintf("vibe session/prompt failed: %v", vibeError(err))
				if opts.ResumeSessionID != "" && vibeSessionNotFound(err) {
					sessionID, resumeRejected = "", true
				}
			}
		} else {
			select {
			case pr := <-promptDone:
				promptStopReason = pr.stopReason
				if pr.stopReason == "cancelled" {
					finalStatus, finalError = "aborted", "vibe cancelled the prompt"
				}
				c.mergeUsage(pr.usage)
				if pr.modelID != "" {
					effectiveModel = pr.modelID
				}
			default:
			}
			waitForACPNotificationQuiescence(runCtx, activity, readerDone, acpNotificationQuietTime, acpVibeDrainGrace)
		}

		duration := time.Since(startTime)
		b.cfg.Logger.Info("vibe finished", "pid", cmd.Process.Pid, "status", finalStatus, "duration", duration.Round(time.Millisecond).String())

		_ = stdin.Close()
		if runCtx.Err() == nil {
			waitForHermesPipeDrain(readerDone, stderrDone, acpVibeDrainGrace)
		}
		stop()
		streamingCurrentTurn.Store(false)
		providerErr.Finalize()
		finalOutput, fullOutput := deliverable.result()
		finalStatus, finalError = promoteACPResultOnProviderError(finalStatus, finalError, fullOutput, providerErr)
		finalStatus, finalError = failACPRunOnStopReason("vibe", finalStatus, finalError, promptStopReason)

		var usageMap map[string]TokenUsage
		if u := c.accumulatedUsage(); acpUsagePresent(u) {
			model := effectiveModel
			if model == "" {
				model = "unknown"
			}
			usageMap = map[string]TokenUsage{model: u}
		}

		resCh <- Result{
			Status:         finalStatus,
			Output:         finalOutput,
			Error:          finalError,
			DurationMs:     duration.Milliseconds(),
			SessionID:      sessionID,
			Usage:          usageMap,
			ResumeRejected: resumeRejected,
		}
	}()

	return &Session{Messages: msgCh, Result: resCh}, nil
}

// Matches the other ACP backends' bound for trailing notifications and pipes.
const acpVibeDrainGrace = 2 * time.Second

// Vibe titles a tool call with a sentence about it, so the stable name comes
// from the call's ACP kind.
func vibeToolName(name, title, kind string) string {
	switch kind {
	case "read":
		return "read_file"
	case "edit":
		return "edit_file"
	case "execute":
		return "terminal"
	case "search":
		return "search_files"
	case "fetch":
		return "web_fetch"
	}
	return hermesToolNameFromTitle(title, kind)
}

func vibeSessionNotFound(err error) bool {
	var rpcErr *acpRPCError
	return errors.As(err, &rpcErr) && rpcErr.Code == vibeErrSessionNotFound
}

// vibeError words Vibe's error codes so the shared failure classifier, which
// reads text, files them correctly. The original error stays wrapped.
func vibeError(err error) error {
	var rpcErr *acpRPCError
	if !errors.As(err, &rpcErr) {
		return err
	}
	switch rpcErr.Code {
	case vibeErrUnauthenticated:
		return fmt.Errorf("vibe is not logged in (sign in with `vibe`, or set MISTRAL_API_KEY for the daemon): %w", err)
	case vibeErrRateOrUsageLimit:
		var data struct {
			Reason string `json:"reason"`
		}
		if json.Unmarshal([]byte(rpcErr.Data), &data) == nil && data.Reason == "usage_limit" {
			return fmt.Errorf("vibe usage limit reached: %w", err)
		}
		return fmt.Errorf("vibe rate limit reached: %w", err)
	case vibeErrContextTooLong:
		return fmt.Errorf("context length exceeded: %w", err)
	case vibeErrModelRequiresUpgrade:
		return fmt.Errorf("this account does not have access to the model: %w", err)
	}
	return err
}

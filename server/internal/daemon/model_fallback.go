package daemon

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync/atomic"
	"time"

	"github.com/multica-ai/multica/server/pkg/protocol"
	"github.com/multica-ai/multica/server/pkg/taskfailure"
)

// maxModelFallbacks bounds the backup list, so a run always ends.
const maxModelFallbacks = 8

// maxFallbackErrorRunes bounds each model's own error in the final report.
const maxFallbackErrorRunes = 400

// modelRow is one tool, model and effort an agent may run with.
type modelRow struct {
	Provider      string `json:"provider"`
	Model         string `json:"model"`
	ThinkingLevel string `json:"thinking_level"`
}

func (r modelRow) label() string {
	tool := strings.ToUpper(r.Provider[:1]) + r.Provider[1:]
	if r.Model == "" {
		return tool
	}
	return tool + " (" + r.Model + ")"
}

// fallbackConditions are the failures that move a run to the next model. A nil
// field keeps the default: every condition is on except a refusal, because
// another model must not answer what one model declined unless the owner says so.
type fallbackConditions struct {
	Quota   *bool `json:"quota"`
	Outage  *bool `json:"outage"`
	Access  *bool `json:"access"`
	Refusal *bool `json:"refusal"`
}

func (c fallbackConditions) allows(reason string) bool {
	on := func(v *bool, def bool) bool {
		if v == nil {
			return def
		}
		return *v
	}
	switch taskfailure.Reason(reason) {
	case taskfailure.ReasonAgentProviderQuotaLimit:
		return on(c.Quota, true)
	case taskfailure.ReasonAgentProviderCapacityOrRateLimit, taskfailure.ReasonAgentProviderServerError:
		return on(c.Outage, true)
	case taskfailure.ReasonAgentProviderAuthOrAccess, taskfailure.ReasonAgentModelNotFoundOrUnavailable, taskfailure.ReasonAgentRuntimeMissingExecutable:
		return on(c.Access, true)
	case taskfailure.ReasonAgentProviderContentFilter:
		return on(c.Refusal, false)
	}
	return false
}

// modelFallbackConfig lives in agent.runtime_config, beside provider-specific
// keys this file does not read.
type modelFallbackConfig struct {
	Fallbacks []modelRow         `json:"fallbacks"`
	On        fallbackConditions `json:"fallback_on"`
}

func decodeModelFallbacks(raw json.RawMessage, log *slog.Logger) modelFallbackConfig {
	var cfg modelFallbackConfig
	if len(raw) == 0 {
		return cfg
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		// A malformed list must not stop the agent's own model from running.
		log.Warn("model fallback: ignoring unreadable configuration", "error", err)
		return modelFallbackConfig{}
	}
	rows := cfg.Fallbacks[:0]
	for _, row := range cfg.Fallbacks {
		row.Provider = strings.TrimSpace(row.Provider)
		if row.Provider == "" {
			continue
		}
		rows = append(rows, row)
		if len(rows) == maxModelFallbacks {
			break
		}
	}
	cfg.Fallbacks = rows
	return cfg
}

// runAttempt carries what the attempts of one task share. A nil *runAttempt is
// a run without backup models and changes nothing.
type runAttempt struct {
	// started is the server's answer to the one start report a task may send.
	started *startTaskResult
	// msgSeq numbers transcript rows across attempts; restarting it would
	// collide with the rows the first model already wrote.
	msgSeq atomic.Int32
	// otherTool is true when this attempt runs another tool than the agent's
	// own, whose session, limits and launch settings do not apply to it.
	otherTool bool
	// continues is true once an earlier attempt prepared the task's folder.
	continues bool
	// notice is shown in the run; handover is told to the model.
	notice   string
	handover string
	// leftoverRef names uncommitted work the previous attempt left off its
	// branch in worktree mode.
	leftoverRef string
}

func (a *runAttempt) usesOtherTool() bool { return a != nil && a.otherTool }

func (a *runAttempt) continuesFolder() bool { return a != nil && a.continues }

// messageSeq returns the counter shared by the attempts of one task.
func (a *runAttempt) messageSeq() *atomic.Int32 {
	if a == nil {
		return new(atomic.Int32)
	}
	return &a.msgSeq
}

type withoutSessionPinKey struct{}

// withoutSessionPin keeps another tool's session id from being stored as the
// agent's own resume pointer while the run is live.
func withoutSessionPin(ctx context.Context) context.Context {
	return context.WithValue(ctx, withoutSessionPinKey{}, true)
}

func sessionPinDisabled(ctx context.Context) bool {
	off, _ := ctx.Value(withoutSessionPinKey{}).(bool)
	return off
}

// triedModel is one row that could not finish the task.
type triedModel struct {
	row    modelRow
	reason string
	detail string
	until  time.Time
}

func (t triedModel) cause() string {
	var cause string
	switch taskfailure.Reason(t.reason) {
	case taskfailure.ReasonAgentProviderQuotaLimit:
		cause = "no quota left"
		if !t.until.IsZero() {
			cause += " until " + t.until.Local().Format("Jan 2, 15:04")
		}
	case taskfailure.ReasonAgentProviderCapacityOrRateLimit:
		cause = "the service is saturated"
	case taskfailure.ReasonAgentProviderServerError:
		cause = "the service is down"
	case taskfailure.ReasonAgentProviderAuthOrAccess:
		cause = "the account is signed out or has no access"
	case taskfailure.ReasonAgentModelNotFoundOrUnavailable:
		cause = "the model is not available"
	case taskfailure.ReasonAgentRuntimeMissingExecutable:
		cause = "the tool is not installed on this machine"
	case taskfailure.ReasonAgentProviderContentFilter:
		cause = "the model declined the request"
	default:
		cause = t.reason
	}
	return cause
}

// runTaskWithFallbacks runs the task with the agent's own model, then with each
// backup in order while the failure is one a different model can get past. A
// claim that names the run's models (run_model) replaces that list; the
// conditions stay the agent's. It stays one task for the server: one start, one
// transcript, one final report.
func (d *Daemon) runTaskWithFallbacks(ctx context.Context, task Task, provider string, slot int, log *slog.Logger) (TaskResult, error) {
	return d.runModels(ctx, task, provider, slot, log, d.runTask)
}

func (d *Daemon) runModels(ctx context.Context, task Task, provider string, slot int, log *slog.Logger, run taskRunnerFunc) (TaskResult, error) {
	if task.Agent == nil {
		return run(ctx, task, provider, slot, log)
	}
	cfg := decodeModelFallbacks(task.Agent.RuntimeConfig, log)
	own := modelRow{Provider: provider, Model: task.Agent.Model, ThinkingLevel: task.Agent.ThinkingLevel}
	chosen, chosenNotice := runModelRows(task.Agent.RunModel)
	if len(chosen) == 0 && len(cfg.Fallbacks) == 0 {
		result, err := run(ctx, task, provider, slot, log)
		if err == nil && result.Status == "completed" {
			d.limits.succeeded(own)
		}
		return result, err
	}

	rows := chosen
	if len(rows) == 0 {
		rows = append([]modelRow{own}, cfg.Fallbacks...)
	}
	shared := &runAttempt{}
	var (
		tried      []triedModel
		usage      []TaskUsageEntry
		last       TaskResult // where the work is: folder, env root, branch
		retired    string
		ownSession = task.PriorSessionID
		prev       string // tool of the attempt that ran just before
		firstCause string
		ran        bool
	)
	for i, row := range rows {
		if (i > 0 || row.Provider != provider) && !d.hasTool(row.Provider) {
			tried = append(tried, triedModel{row: row, reason: taskfailure.ReasonAgentRuntimeMissingExecutable.String()})
			continue
		}
		if cfg.On.allows(taskfailure.ReasonAgentProviderQuotaLimit.String()) {
			if skip, known := d.quotaBlocks(task.RuntimeID, row, own, tried); known {
				tried = append(tried, skip)
				continue
			}
		}

		attempt := task
		agentCopy := *task.Agent
		agentCopy.Model, agentCopy.ThinkingLevel = row.Model, row.ThinkingLevel
		shared.otherTool = row.Provider != provider
		shared.continues = ran
		if shared.otherTool {
			// Flags, tier and provider settings are written for the agent's own
			// tool; another CLI would reject them or read them differently.
			agentCopy.CustomArgs = nil
			agentCopy.ServiceTier = ""
			agentCopy.RuntimeConfig = nil
			attempt.ModelOverride = ""
		}
		attempt.Agent = &agentCopy
		attempt.attempt = shared
		shared.notice, shared.handover = "", ""
		if len(tried) > 0 {
			shared.notice = fallbackNotice(row, tried)
			shared.handover = fallbackHandover(shared, tried, ran)
		}
		if !ran && chosenNotice != "" {
			shared.notice = strings.TrimSpace(chosenNotice + "\n\n" + shared.notice)
		}
		if ran {
			if last.WorkDir != "" {
				attempt.PriorWorkDir = last.WorkDir
			}
		}
		switch {
		case shared.otherTool, prev != "" && prev != provider:
			// The conversation belongs to another tool, or missed its work.
			attempt.PriorSessionID = ""
			attempt.PriorSessionResumeUnavailable = true
		case ran:
			attempt.PriorSessionID = ownSession
			if ownSession == "" {
				attempt.PriorSessionResumeUnavailable = true
			}
		}

		runCtx := ctx
		if shared.otherTool {
			runCtx = withoutSessionPin(ctx)
		}
		if len(tried) > 0 {
			log.Info("model fallback: starting the next model",
				"model", row.label(), "previous", tried[len(tried)-1].row.label(), "reason", tried[len(tried)-1].reason)
		}
		if len(chosen) > 0 || len(tried) > 0 {
			d.reportRunModel(ctx, task.ID, protocol.RunModelReport{Ran: wireRow(row), Switches: switches(tried)}, log)
		}
		result, err := run(runCtx, attempt, row.Provider, slot, log)
		ran, prev = true, row.Provider
		usage = mergeUsageEntries(usage, result.Usage)
		result.Usage = usage
		result.ranProvider = row.Provider
		if result.RetiredSessionID != "" && !shared.otherTool {
			retired = result.RetiredSessionID
			if retired == ownSession {
				ownSession = ""
			}
		}
		result.RetiredSessionID = retired
		if result.BranchName == "" {
			result.BranchName = last.BranchName
		}
		if shared.otherTool {
			// Stored on the agent's own runtime, this id would be resumed by
			// the wrong tool. The server also records that the next run did not
			// see this work, so it is told to read the history.
			result.SessionID = ""
			result.SessionRolloutMissing = true
		} else if result.SessionID != "" && result.SessionID != retired {
			ownSession = result.SessionID
		}

		reason, failed := fallbackReason(result, err)
		if !failed {
			if err == nil && result.Status == "completed" {
				d.limits.succeeded(row)
			}
			return result, err
		}
		if !cfg.On.allows(reason) || ctx.Err() != nil || d.taskWasStopped(ctx, task.ID) {
			return result, err
		}
		detail := result.Comment
		if err != nil {
			detail = err.Error()
		}
		var until time.Time
		if reason == taskfailure.ReasonAgentProviderQuotaLimit.String() {
			until = d.limits.blockedUntil(row, time.Now())
		}
		tried = append(tried, triedModel{row: row, reason: reason, detail: detail, until: until})
		if firstCause == "" {
			firstCause = reason
		}
		last = keepWorkLocation(last, result)
	}

	if firstCause == "" {
		firstCause = tried[0].reason
	}
	log.Warn("model fallback: no model could finish the task", "models_tried", len(tried), "failure_reason", firstCause)
	if len(chosen) > 0 && ctx.Err() == nil {
		exhausted := &protocol.ModelsExhausted{NothingRan: !ran}
		if until := firstReturn(tried); !until.IsZero() {
			exhausted.Until = &until
		}
		if d.reportRunModel(ctx, task.ID, protocol.RunModelReport{Switches: switches(tried), Exhausted: exhausted}, log).Held {
			// The server queued the run again: it is no longer this claim's.
			return TaskResult{}, errRunHeld
		}
	}
	final := TaskResult{
		Status:           "blocked",
		Comment:          fallbackExhausted(tried),
		FailureReason:    firstCause,
		SessionID:        ownSession,
		RetiredSessionID: retired,
		WorkDir:          last.WorkDir,
		DurableWorkDir:   last.DurableWorkDir,
		EnvRoot:          last.EnvRoot,
		BranchName:       last.BranchName,
		Usage:            usage,
		ranProvider:      last.ranProvider,
	}
	return final, nil
}

var errRunHeld = fmt.Errorf("the run waits for its plan: %w", errStartClaimRejected)

// runModelRows is the list a claim names, if any.
func runModelRows(m *protocol.RunModel) ([]modelRow, string) {
	if m == nil {
		return nil, ""
	}
	var rows []modelRow
	for _, r := range m.Rows {
		// The chosen model and its backups, then the agent's own list.
		if provider := strings.TrimSpace(r.Provider); provider != "" && len(rows) < 2*(maxModelFallbacks+1) {
			rows = append(rows, modelRow{Provider: provider, Model: r.Model, ThinkingLevel: r.ThinkingLevel})
		}
	}
	return rows, m.Notice
}

func wireRow(r modelRow) *protocol.ModelRow {
	return &protocol.ModelRow{Provider: r.Provider, Model: r.Model, ThinkingLevel: r.ThinkingLevel}
}

func switches(tried []triedModel) []protocol.ModelSwitch {
	out := make([]protocol.ModelSwitch, 0, len(tried))
	for _, t := range tried {
		s := protocol.ModelSwitch{Provider: t.row.Provider, Model: t.row.Model, Reason: t.reason}
		if until := t.until; !until.IsZero() {
			s.Until = &until
		}
		out = append(out, s)
	}
	return out
}

// firstReturn is when the first of the spent plans comes back.
func firstReturn(tried []triedModel) time.Time {
	var first time.Time
	for _, t := range tried {
		if !t.until.IsZero() && (first.IsZero() || t.until.Before(first)) {
			first = t.until
		}
	}
	return first
}

// reportRunModel is best effort: a server without the route, or an unreachable
// one, leaves the run to end as it always has.
func (d *Daemon) reportRunModel(ctx context.Context, taskID string, report protocol.RunModelReport, log *slog.Logger) protocol.RunModelReply {
	if d.client == nil {
		return protocol.RunModelReply{}
	}
	reportCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	reply, err := d.client.ReportRunModel(reportCtx, taskID, report)
	if err != nil {
		log.Warn("model fallback: report the run's model failed", "error", err)
		return protocol.RunModelReply{}
	}
	return reply
}

// fallbackReason returns why an attempt failed, in the shared failure taxonomy.
// failed is false for any outcome another model must not replace: success, a
// stop, a claim that belongs to someone else, or work the daemon had to keep in
// its worktree.
func fallbackReason(result TaskResult, err error) (reason string, failed bool) {
	if err != nil {
		var preserved *worktreePreservedError
		if errors.Is(err, errStartClaimRejected) || errors.As(err, &preserved) {
			return "", false
		}
		return taskRunFailureReason(err), true
	}
	if result.Status != "blocked" {
		return "", false
	}
	return result.FailureReason, true
}

// taskWasStopped asks the server before spending another model's quota: a stop
// can land in the seconds between two polls. An unreachable server is not a
// stop.
func (d *Daemon) taskWasStopped(ctx context.Context, taskID string) bool {
	if d.client == nil {
		return false
	}
	statusCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	status, err := d.client.GetTaskStatus(statusCtx, taskID)
	return shouldInterruptAgent(status, err)
}

func (d *Daemon) hasTool(provider string) bool {
	_, ok := d.agents()[provider]
	return ok
}

// quotaBlocks reports a row whose account is known to be out of quota, either
// from this run or from what its tool last reported.
func (d *Daemon) quotaBlocks(runtimeID string, row, own modelRow, tried []triedModel) (triedModel, bool) {
	quota := taskfailure.ReasonAgentProviderQuotaLimit.String()
	// A custom runtime profile may sign in to another account than the
	// machine's own tool, which is the one the recorded limits describe.
	if rt := d.findRuntime(runtimeID); rt == nil || rt.ProfileID == "" || row != own {
		if until := d.limits.blockedUntil(row, time.Now()); !until.IsZero() {
			return triedModel{row: row, reason: quota, until: until}, true
		}
	}
	for _, t := range tried {
		if t.reason != quota || t.row.Provider != row.Provider {
			continue
		}
		// Weekly limits can cover one model family only. The tool said so
		// when the recorded limit applies to the failed row but not this one.
		if !t.until.IsZero() && d.limits.blockedUntil(row, time.Now()).IsZero() {
			continue
		}
		return triedModel{row: row, reason: quota, until: t.until}, true
	}
	return triedModel{}, false
}

func keepWorkLocation(last, result TaskResult) TaskResult {
	if result.WorkDir != "" {
		last.WorkDir, last.DurableWorkDir = result.WorkDir, result.DurableWorkDir
	}
	if result.EnvRoot != "" {
		last.EnvRoot = result.EnvRoot
	}
	if result.BranchName != "" {
		last.BranchName = result.BranchName
	}
	last.ranProvider = result.ranProvider
	return last
}

func mergeUsageEntries(a, b []TaskUsageEntry) []TaskUsageEntry {
	merged := append([]TaskUsageEntry(nil), a...)
next:
	for _, entry := range b {
		for i := range merged {
			if merged[i].Provider != entry.Provider || merged[i].Model != entry.Model {
				continue
			}
			merged[i].InputTokens += entry.InputTokens
			merged[i].OutputTokens += entry.OutputTokens
			merged[i].CacheReadTokens += entry.CacheReadTokens
			merged[i].CacheWriteTokens += entry.CacheWriteTokens
			merged[i].CostUSDTicks += entry.CostUSDTicks
			merged[i].QuotaRefused = merged[i].QuotaRefused || entry.QuotaRefused
			continue next
		}
		merged = append(merged, entry)
	}
	return merged
}

func fallbackNotice(row modelRow, tried []triedModel) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Multica: **%s** takes over.", row.label())
	for _, t := range tried {
		fmt.Fprintf(&b, " %s: %s.", t.row.label(), t.cause())
	}
	return b.String()
}

func fallbackHandover(a *runAttempt, tried []triedModel, workStarted bool) string {
	if !workStarted {
		// Nothing ran yet: this model is simply the one doing the task.
		return ""
	}
	var b strings.Builder
	b.WriteString("## Taking over from another model\n\n")
	fmt.Fprintf(&b, "Another model (%s) started this same task and had to stop: %s. You continue its work in the same folder. Its conversation is not available to you.\n\n",
		tried[len(tried)-1].row.label(), tried[len(tried)-1].cause())
	b.WriteString("Before you change anything:\n")
	b.WriteString("1. Read the issue and its latest comments. The other model may already have posted a comment, moved the issue or opened a pull request.\n")
	b.WriteString("2. Look at the work already there: `git status`, `git log` and `git diff` in each repository of the folder.\n")
	b.WriteString("3. Continue from that state. Do not redo finished work, and do not post, open or send a second time what already exists.\n")
	if a.leftoverRef != "" {
		fmt.Fprintf(&b, "\nIts uncommitted changes were saved outside the branch. `git show %s` lists them; `git restore --source=%s -- <path>` brings a file back.\n", a.leftoverRef, a.leftoverRef)
	}
	b.WriteString("\n")
	return b.String()
}

func fallbackExhausted(tried []triedModel) string {
	var b strings.Builder
	b.WriteString("No model could finish this task.")
	var nearest time.Time
	for _, t := range tried {
		fmt.Fprintf(&b, "\n- %s: %s", t.row.label(), t.cause())
		if detail := strings.TrimSpace(t.detail); detail != "" {
			if runes := []rune(detail); len(runes) > maxFallbackErrorRunes {
				detail = string(runes[:maxFallbackErrorRunes]) + "…"
			}
			fmt.Fprintf(&b, " (%s)", detail)
		}
		if !t.until.IsZero() && (nearest.IsZero() || t.until.Before(nearest)) {
			nearest = t.until
		}
	}
	if !nearest.IsZero() {
		fmt.Fprintf(&b, "\nThe first quota comes back on %s.", nearest.Local().Format("Jan 2, 15:04"))
	}
	return b.String()
}

// startTaskOnce reports the start a single time per task. The server refuses a
// second one, and a later attempt runs inside the task the first one started.
func (d *Daemon) startTaskOnce(ctx context.Context, task Task, supplementSupported bool, capabilities ...string) (startTaskResult, error) {
	if task.attempt != nil && task.attempt.started != nil {
		started := *task.attempt.started
		// Live messages were agreed for the first tool; this one may not take them.
		started.SupplementNegotiated = started.SupplementNegotiated && supplementSupported
		return started, nil
	}
	started, err := d.client.StartTask(ctx, task, capabilities...)
	if err == nil && task.attempt != nil {
		task.attempt.started = &started
	}
	return started, err
}

// rateLimitRuntime returns the runtime whose account this run spends: the
// task's own, or for a backup on another tool that tool's runtime in the same
// workspace. Empty when the workspace has none.
func (d *Daemon) rateLimitRuntime(task Task, provider string) string {
	if !task.attempt.usesOtherTool() {
		return task.RuntimeID
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	ws := d.workspaces[task.WorkspaceID]
	if ws == nil {
		return ""
	}
	for _, id := range ws.runtimeIDs {
		if rt, ok := d.runtimeIndex[id]; ok && rt.Provider == provider && rt.ProfileID == "" {
			return id
		}
	}
	return ""
}

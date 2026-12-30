package agent

// CanForkSession reports whether a provider can continue a session from one of
// its earlier turns without changing that session.
func CanForkSession(provider string) bool {
	return provider == "claude" || provider == "codex"
}

// warmSessionID is the session a parked process may be taken from. A fork
// starts its own process: the parked one holds the turns after the fork point.
func (o ExecOptions) warmSessionID() string {
	if o.ResumeForkAt != "" {
		return ""
	}
	return o.ResumeSessionID
}

func claudeForkArgs(opts ExecOptions) []string {
	if opts.ResumeForkAt == "" {
		return nil
	}
	return []string{"--resume-session-at", opts.ResumeForkAt, "--fork-session"}
}

// codexResumeMethod names the request that continues a thread, and completes
// its parameters when that request is a fork.
func codexResumeMethod(params map[string]any, opts ExecOptions) string {
	if opts.ResumeForkAt == "" {
		return "thread/resume"
	}
	params["lastTurnId"] = opts.ResumeForkAt
	return "thread/fork"
}

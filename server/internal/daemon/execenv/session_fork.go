package execenv

import "log/slog"

// CarryCodexSession makes a session of one conversation readable from the
// session store of another, and reports whether it is there. A conversation
// without a store of its own keeps its sessions in the shared Codex home, which
// every conversation of that kind reads already.
func CarryCodexSession(profile string, from, to TaskContextForEnv, sessionID string, logger *slog.Logger) bool {
	source, target := CodexSessionStorePath(profile, from), CodexSessionStorePath(profile, to)
	if sessionID == "" || source == "" || target == "" {
		return false
	}
	if len(findCodexRollouts(target, sessionID)) > 0 {
		return true
	}
	if err := exposeResumeRollout(source, target, sessionID, logger); err != nil {
		logger.Warn("execenv: could not carry the codex session into this conversation", "session_id", sessionID, "error", err)
		return false
	}
	return true
}

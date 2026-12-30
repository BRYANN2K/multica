package agent

import (
	"context"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/pkg/taskfailure"
)

// The session/new shape follows a capture from vibe-acp 3.2.10: each `model`
// choice lists its own levels and `thinking` describes the current model.
const fakeVibeACP = `#!/bin/sh
dir=$(dirname "$0")
echo "args:$*" >> "$dir/requests"
model='{"id":"model","category":"model","currentValue":"alpha","options":[{"value":"alpha","name":"Alpha","_meta":{"thinking_levels":["low","high"]}},{"value":"beta","name":"Beta","_meta":{"thinking_levels":["low","medium"]}},{"value":"plain","name":"Plain","_meta":{"thinking_levels":[]}}]}'
beta=$(printf '%s' "$model" | sed 's/"currentValue":"alpha"/"currentValue":"beta"/')
thinking='{"id":"thinking","category":"thought_level","currentValue":"high","options":[{"value":"low","name":"Low"},{"value":"high","name":"High"}]}'
switched='{"id":"thinking","category":"thought_level","currentValue":"low","options":[{"value":"low","name":"Low"},{"value":"medium","name":"Medium"}]}'
effort=$(printf '%s' "$switched" | sed 's/"currentValue":"low"/"currentValue":"medium"/')
mode='{"id":"mode","category":"mode","currentValue":"accept-edits","options":[]}'
reply() { printf '{"jsonrpc":"2.0","id":%s,%s}\n' "$id" "$1"; }
while IFS= read -r line; do
  printf '%s\n' "$line" >> "$dir/requests"
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$line" in
  *'"method":"initialize"'*)
    reply '"result":{"protocolVersion":1,"agentCapabilities":{"loadSession":true,"mcpCapabilities":{"http":true,"sse":false}}}' ;;
  *'"method":"session/new"'*)
    if [ -f "$dir/signed-out" ]; then
      reply '"error":{"code":-32000,"message":"Sign in to Mistral to continue."}'
    else
      reply '"result":{"sessionId":"s","configOptions":['"$mode,$model,$thinking"']}'
    fi ;;
  *'"method":"session/load"'*)
    reply '"error":{"code":-32002,"message":"Session not found: gone","data":{"sessionId":"gone"}}' ;;
  *'"method":"session/set_config_option"'*'"configId":"model"'*)
    reply '"result":{"configOptions":['"$mode,$beta,$switched"']}' ;;
  *'"method":"session/set_config_option"'*'"configId":"thinking"'*)
    reply '"result":{"configOptions":['"$mode,$beta,$effort"']}' ;;
  *'"method":"session/set_config_option"'*)
    reply '"result":{"configOptions":[]}' ;;
  *'"method":"_account/read"'*)
    reply '"result":{"status":"ready","plan":{"kind":"chat","name":"P","title":"Plan"},"apiKey":{"preview":"****abcd","scope":"vibe"},"budget":{"usagePercentage":12.5,"resetAt":"2031-02-01T00:00:00Z","windows":[{"name":"week","usagePercentage":40,"resetsAt":"2031-01-08T00:00:00Z"}]}}' ;;
  *'"method":"session/prompt"'*)
    if [ -f "$dir/limit" ]; then
      reply '"error":{"code":-31001,"message":"You are out of Vibe allowance.","data":{"reason":"usage_limit"}}'
    else
      printf '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"pong"}}}}\n'
      reply '"result":{"stopReason":"end_turn","usage":{"inputTokens":10,"outputTokens":2,"totalTokens":12}}'
    fi ;;
  esac
done
`

func writeFakeVibeACP(t *testing.T, markers ...string) (path string, requests func() string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake binary requires a POSIX shell")
	}
	dir := t.TempDir()
	path = filepath.Join(dir, "vibe-acp")
	writeTestExecutable(t, path, []byte(fakeVibeACP))
	for _, marker := range markers {
		if err := os.WriteFile(filepath.Join(dir, marker), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return path, func() string {
		raw, _ := os.ReadFile(filepath.Join(dir, "requests"))
		return string(raw)
	}
}

func runFakeVibe(t *testing.T, path string, opts ExecOptions) Result {
	t.Helper()
	backend, err := New("vibe", Config{ExecutablePath: path, Logger: slog.Default()})
	if err != nil {
		t.Fatal(err)
	}
	opts.Timeout = 20 * time.Second
	session, err := backend.Execute(t.Context(), "say pong", opts)
	if err != nil {
		t.Fatal(err)
	}
	for range session.Messages {
	}
	return <-session.Result
}

func TestVibeDiscoveryReadsEachModelsLevels(t *testing.T) {
	path, requests := writeFakeVibeACP(t)
	models, err := discoverVibeModels(context.Background(), NewCommand(path, nil))
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 3 {
		t.Fatalf("models = %+v", models)
	}
	alpha, beta, plain := models[0], models[1], models[2]
	if !alpha.Default || alpha.Thinking.DefaultLevel != "high" {
		t.Errorf("alpha = %+v", alpha)
	}
	if got := thinkingValues(beta.Thinking); strings.Join(got, ",") != "low,medium" || beta.Thinking.DefaultLevel != "" {
		t.Errorf("beta levels = %v, default %q", got, beta.Thinking.DefaultLevel)
	}
	if plain.Thinking != nil {
		t.Errorf("plain thinking = %+v, want none", plain.Thinking)
	}
	log := requests()
	if !strings.HasPrefix(log, "args:\n") {
		t.Errorf("vibe-acp must be started without a subcommand: %q", strings.SplitN(log, "\n", 2)[0])
	}
	if strings.Contains(log, `"authenticate"`) || strings.Contains(log, `"session/prompt"`) {
		t.Errorf("discovery sent a forbidden request:\n%s", log)
	}
}

func TestVibeSignedOut(t *testing.T) {
	path, _ := writeFakeVibeACP(t, "signed-out")
	if _, err := discoverVibeModels(context.Background(), NewCommand(path, nil)); err == nil || !strings.Contains(err.Error(), "not logged in") {
		t.Fatalf("discovery error = %v", err)
	}
	snapshot, err := ProbeRateLimits(context.Background(), "vibe", NewCommand(path, nil))
	if err != nil || snapshot == nil || snapshot.Unavailable != RateLimitsSignedOut {
		t.Fatalf("snapshot = %+v, err = %v", snapshot, err)
	}
	result := runFakeVibe(t, path, ExecOptions{Cwd: t.TempDir()})
	if result.Status != "failed" || taskfailure.Classify(result.Error) != taskfailure.ReasonAgentProviderAuthOrAccess {
		t.Fatalf("result = %+v", result)
	}
}

func TestVibeRunSetsModelEffortAndMode(t *testing.T) {
	path, requests := writeFakeVibeACP(t)
	cwd := t.TempDir()
	skills := filepath.Join(VibeContextDir(cwd), ".vibe", "skills")
	if err := os.MkdirAll(skills, 0o755); err != nil {
		t.Fatal(err)
	}
	result := runFakeVibe(t, path, ExecOptions{Cwd: cwd, Model: "beta", ThinkingLevel: "medium"})
	if result.Status != "completed" || result.Output != "pong" || result.SessionID != "s" {
		t.Fatalf("result = %+v", result)
	}
	if usage := result.Usage["beta"]; usage.InputTokens != 10 || usage.OutputTokens != 2 {
		t.Errorf("usage = %+v", result.Usage)
	}
	log := requests()
	for _, want := range []string{
		`"additionalDirectories":["` + VibeContextDir(cwd) + `"]`,
		`"value":"beta"`, `"value":"medium"`, `"value":"auto-approve"`,
	} {
		if !strings.Contains(log, want) {
			t.Errorf("requests lack %s:\n%s", want, log)
		}
	}
}

// Vibe runs hooks from an extra directory, so a repository that ships its own
// file there must not get the folder announced.
func TestVibeContextRootsRefusesForeignFiles(t *testing.T) {
	cwd := t.TempDir()
	if roots := vibeContextRoots(cwd); roots != nil {
		t.Fatalf("roots without skills = %v", roots)
	}
	vibeDir := filepath.Join(VibeContextDir(cwd), ".vibe")
	if err := os.MkdirAll(filepath.Join(vibeDir, "skills"), 0o755); err != nil {
		t.Fatal(err)
	}
	if roots := vibeContextRoots(cwd); len(roots) != 1 {
		t.Fatalf("roots = %v", roots)
	}
	if err := os.WriteFile(filepath.Join(vibeDir, "hooks.toml"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if roots := vibeContextRoots(cwd); roots != nil {
		t.Fatalf("roots with a hooks file = %v", roots)
	}
}

func TestVibeRejectedResumeAndUsageLimit(t *testing.T) {
	path, _ := writeFakeVibeACP(t)
	result := runFakeVibe(t, path, ExecOptions{Cwd: t.TempDir(), ResumeSessionID: "gone"})
	if result.Status != "failed" || !result.ResumeRejected {
		t.Fatalf("resume result = %+v", result)
	}

	path, _ = writeFakeVibeACP(t, "limit")
	result = runFakeVibe(t, path, ExecOptions{Cwd: t.TempDir()})
	if result.Status != "failed" || result.ResumeRejected || taskfailure.Classify(result.Error) != taskfailure.ReasonAgentProviderQuotaLimit {
		t.Fatalf("limit result = %+v", result)
	}
}

func TestVibeQuotaFromAccount(t *testing.T) {
	path, requests := writeFakeVibeACP(t)
	snapshot, err := ProbeRateLimits(context.Background(), "vibe", NewCommand(path, nil))
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.PlanType != "Plan" || len(snapshot.Windows) != 2 {
		t.Fatalf("snapshot = %+v", snapshot)
	}
	weekly, monthly := snapshot.Windows[0], snapshot.Windows[1]
	if weekly.Kind != RateLimitWindowWeekly || *weekly.UsedPercent != 40 || weekly.ResetsAt == nil {
		t.Errorf("weekly = %+v", weekly)
	}
	if monthly.Kind != RateLimitWindowMonthly || *monthly.UsedPercent != 12.5 || monthly.ResetsAt == nil {
		t.Errorf("monthly = %+v", monthly)
	}
	encoded, err := json.Marshal(snapshot)
	if err != nil || strings.Contains(string(encoded), "abcd") {
		t.Errorf("snapshot leaks the key preview: %s", encoded)
	}
	if log := requests(); strings.Contains(log, `"session/prompt"`) {
		t.Errorf("quota probe sent a prompt:\n%s", log)
	}
}

func TestParseVibeAccountWithoutBudget(t *testing.T) {
	for _, tc := range []struct{ raw, reason string }{
		{`{"status":"unauthorized"}`, RateLimitsSignedOut},
		{`{"status":"missing_key"}`, RateLimitsSignedOut},
		{`{"status":"ready","plan":{"kind":"api"}}`, RateLimitsAPIKey},
		{`{"status":"ready","plan":{"kind":"chat"}}`, RateLimitsNotExposed},
	} {
		snapshot, err := parseVibeAccount(json.RawMessage(tc.raw))
		if err != nil || snapshot == nil || snapshot.Unavailable != tc.reason {
			t.Errorf("%s: snapshot = %+v, err = %v", tc.raw, snapshot, err)
		}
	}
	// A billing outage says nothing: the last reading stays.
	if snapshot, err := parseVibeAccount(json.RawMessage(`{"status":"unavailable"}`)); snapshot != nil || err != nil {
		t.Errorf("unavailable: snapshot = %+v, err = %v", snapshot, err)
	}
}

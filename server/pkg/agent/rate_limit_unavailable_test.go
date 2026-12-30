package agent

import (
	"context"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestCodexProbeSaysWhyThereIsNoQuota(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake binary requires a POSIX shell")
	}
	for name, tc := range map[string]struct {
		account, limits, key, want string
		windows                    int
	}{
		"signed out":         {account: `"result":{"account":null,"requiresOpenaiAuth":true}`, want: RateLimitsSignedOut},
		"api key":            {account: `"result":{"account":{"type":"apiKey"},"requiresOpenaiAuth":true}`, want: RateLimitsAPIKey},
		"env key":            {account: `"result":{"account":null,"requiresOpenaiAuth":true}`, key: "k", want: RateLimitsAPIKey},
		"own model provider": {account: `"result":{"account":null,"requiresOpenaiAuth":false}`, want: RateLimitsNotExposed},
		"too old for limits": {account: `"error":{"code":-32601,"message":"no"}`, limits: `"error":{"code":-32601,"message":"no"}`, want: RateLimitsNotExposed},
		"spend cap": {
			account: `"result":{"account":{"type":"chatgpt"},"requiresOpenaiAuth":true}`,
			limits:  `"result":{"rateLimits":{"individualLimit":{"limit":"10","used":"4","remainingPercent":60,"resetsAt":1900000000}}}`,
			windows: 1,
		},
		"no spend cap": {
			account: `"result":{"account":{"type":"chatgpt"},"requiresOpenaiAuth":true}`,
			limits:  `"result":{"rateLimits":{"planType":"x","primary":{"usedPercent":1},"individualLimit":{"limit":"unlimited","used":"4","remainingPercent":100,"resetsAt":1900000000}}}`,
			windows: 1,
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv("OPENAI_API_KEY", tc.key)
			script := filepath.Join(t.TempDir(), "codex")
			writeTestExecutable(t, script, []byte(`#!/bin/sh
while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) echo '{"id":1,"result":{}}' ;;
    *'"account/read"'*) echo '{"id":2,`+tc.account+`}' ;;
    *'"account/rateLimits/read"'*) echo '{"id":3,`+tc.limits+`}' ;;
  esac
done
`))
			snap, err := ProbeRateLimits(context.Background(), "codex", NewCommand(script, nil))
			if err != nil || snap == nil {
				t.Fatalf("ProbeRateLimits = (%+v, %v)", snap, err)
			}
			if snap.Unavailable != tc.want || len(snap.Windows) != tc.windows || snap.Windows == nil {
				t.Fatalf("snapshot = %+v, want reason %q and %d windows", snap, tc.want, tc.windows)
			}
			if name == "spend cap" && *snap.Windows[0].UsedPercent != 40 {
				t.Fatalf("used = %v, want 40", *snap.Windows[0].UsedPercent)
			}
		})
	}
}

func TestAntigravityProbeSaysSignedOut(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake binary requires a POSIX shell")
	}
	script := filepath.Join(t.TempDir(), "agy")
	writeTestExecutable(t, script, []byte(`#!/bin/sh
if [ "$1" = "--version" ]; then echo "1.6.4"; exit 0; fi
echo "Error: Please sign in to view account usage." >&2
exit 1
`))
	snap, err := ProbeRateLimits(context.Background(), "antigravity", NewCommand(script, nil))
	if err != nil || snap == nil || snap.Unavailable != RateLimitsSignedOut {
		t.Fatalf("ProbeRateLimits = (%+v, %v), want signed out", snap, err)
	}
}

func TestDevinQuotaIsNotExposed(t *testing.T) {
	snap, err := ProbeRateLimits(context.Background(), "devin", NewCommand(filepath.Join(t.TempDir(), "absent"), nil))
	if err != nil || snap == nil || snap.Unavailable != RateLimitsNotExposed || len(snap.Windows) != 0 {
		t.Fatalf("ProbeRateLimits = (%+v, %v)", snap, err)
	}
}

func TestAntigravityUsageLabelNamesTheWindowOnly(t *testing.T) {
	stdout := []byte(`{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"w","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.5},{"id":"h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":1}]}]}}}`)
	snap, _, err := parseAntigravityUsageStdout(stdout, time.Unix(1900000000, 0))
	if err != nil || snap == nil || len(snap.Windows) != 2 {
		t.Fatalf("parse = (%+v, %v)", snap, err)
	}
	if got := []string{snap.Windows[0].Label, snap.Windows[1].Label}; got[0] != "Gemini Models · Five Hour Limit" || got[1] != "Gemini Models · Weekly Limit" {
		t.Fatalf("labels = %q", got)
	}
}

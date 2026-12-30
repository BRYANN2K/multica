package agent

import (
	"context"
	"path/filepath"
	"runtime"
	"testing"
)

func writeFakeCodexCatalogServer(t *testing.T, account string) Command {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake binary requires a POSIX shell")
	}
	path := filepath.Join(t.TempDir(), "codex")
	writeTestExecutable(t, path, []byte(`#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.179.0"; exit 0; fi
[ "$1" = "app-server" ] || exit 1
while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) echo '{"id":1,"result":{}}' ;;
    *'"account/read"'*) echo '{"id":2,"result":`+account+`}' ;;
    *'"cursor":"next"'*) echo '{"id":4,"result":{"data":[{"id":"c","model":"c","displayName":"C-Model","hidden":false,"isDefault":false,"defaultReasoningEffort":"low","supportedReasoningEfforts":[]}],"nextCursor":null}}' ;;
    *'"model/list"'*) echo '{"id":3,"result":{"data":[{"id":"a","model":"a","displayName":"A-Model","hidden":false,"isDefault":false,"defaultReasoningEffort":"low","supportedReasoningEfforts":[{"reasoningEffort":"low","description":"Quick"}],"serviceTiers":[{"id":"priority","name":"Fast","description":"d"}]},{"id":"row-b","model":"b","displayName":"B-Model","hidden":false,"isDefault":true,"defaultReasoningEffort":"max","supportedReasoningEfforts":[{"reasoningEffort":"max","description":""}]},{"id":"h","model":"h","displayName":"H","hidden":true,"isDefault":false,"defaultReasoningEffort":"low","supportedReasoningEfforts":[]}],"nextCursor":"next"}}' ;;
  esac
done
`))
	return NewCommand(path, nil)
}

func TestDiscoverCodexCatalogFromAppServer(t *testing.T) {
	cmd := writeFakeCodexCatalogServer(t, `{"account":{"type":"chatgpt"},"requiresOpenaiAuth":true}`)
	catalog := discoverCodexCatalog(context.Background(), cmd)
	if catalog.Fallback || len(catalog.Models) != 3 {
		t.Fatalf("catalog = %+v, want three verified models over two pages", catalog)
	}
	a, b := catalog.Models[0], catalog.Models[1]
	if a.ID != "a" || a.Label != "A-Model" || a.Default || a.Thinking.DefaultLevel != "low" || a.ServiceTiers[0].ID != "priority" {
		t.Errorf("first model = %+v", a)
	}
	if b.ID != "b" || !b.Default || b.Thinking.SupportedLevels[0].Value != "max" {
		t.Errorf("second model = %+v, want codex's own default", b)
	}
}

func TestDiscoverCodexCatalogSignedOutIsUnverified(t *testing.T) {
	cmd := writeFakeCodexCatalogServer(t, `{"account":null,"requiresOpenaiAuth":true}`)
	catalog := discoverCodexCatalog(context.Background(), cmd)
	if !catalog.Fallback || len(catalog.Models) != 3 {
		t.Fatalf("catalog = %+v, want the bundled list marked unverified", catalog)
	}
}

func TestDiscoverCodexCatalogWithoutAnySourceIsEmpty(t *testing.T) {
	catalog := discoverCodexCatalog(context.Background(), NewCommand(filepath.Join(t.TempDir(), "absent"), nil))
	if !catalog.Fallback || len(catalog.Models) != 0 {
		t.Fatalf("catalog = %+v, want nothing rather than a guessed list", catalog)
	}
}

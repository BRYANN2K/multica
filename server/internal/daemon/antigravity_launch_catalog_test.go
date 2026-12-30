package daemon

import (
	"context"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/multica-ai/multica/server/pkg/agent"
)

// An agy process next to the prompt can make its sign-in time out, so settling a
// task's known model must not run discovery, even with a Thinking level set.
func TestAntigravityTaskSelectionUsesTheLastCatalog(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake binary requires a POSIX shell")
	}
	path := filepath.Join(t.TempDir(), "agy")
	writeTestExecutable(t, path, []byte(`#!/bin/sh
if [ "$1" = "--help" ]; then echo '  --effort   Reasoning effort (low|medium|high)' >&2; exit 0; fi
printf 'alpha-high\tAlpha (High)\nalpha-low\tAlpha (Low)\n'
`))
	cmd := agent.NewCommand(path, nil)
	if _, err := agent.ListModels(context.Background(), "antigravity", cmd); err != nil {
		t.Fatal(err)
	}

	orig := listModels
	listModels = func(context.Context, string, agent.Command) (agent.Catalog, error) {
		t.Error("discovery ran for a model the last catalog names")
		return agent.Catalog{}, nil
	}
	t.Cleanup(func() { listModels = orig })

	for _, in := range []taskModelSelection{
		{Model: "alpha", ThinkingLevel: "low"},
		{Model: "alpha-high", ThinkingLevel: "low"},
	} {
		got := resolveTaskModelSelection(context.Background(), "antigravity", cmd, in, quietTaskLog())
		if got.Model != in.Model || got.ThinkingLevel != "low" {
			t.Errorf("selection(%+v) = %+v", in, got)
		}
	}
}

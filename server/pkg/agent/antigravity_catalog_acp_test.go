package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

// The session/new shape follows a capture from agy 1.6.4: models.availableModels
// repeats every model per effort level, the `model` option lists base models and
// `thought_level` describes the session's current model only.
const fakeAgyACP = `#!/bin/sh
dir=$(dirname "$0")
echo "$1" >> "$dir/calls"
levels() { echo '{"id":"thought_level","category":"thought_level","currentValue":"high","options":['"$1"']}'; }
four='{"value":"low","name":"Low"},{"value":"medium","name":"Medium"},{"value":"high","name":"High"},{"value":"xhigh","name":"Extra"}'
two='{"value":"low","name":"Low"},{"value":"high","name":"High"}'
model='{"id":"model","category":"model","currentValue":"alpha","options":[{"value":"alpha","name":"Alpha"},{"value":"beta","name":"Beta"},{"value":"plain","name":"Plain"}]}'
case "$1" in
--help)
  [ -f "$dir/no-help" ] && kill -KILL $$
  echo '  --effort   Reasoning effort (none|low|medium|high|xhigh|max)' >&2
  if [ ! -f "$dir/old" ]; then
    echo 'Available subcommands:' >&2
    echo '  acp             Start the Agent Client Protocol (ACP) stdio server' >&2
  fi
  exit 0 ;;
models)
  [ -f "$dir/signed-out" ] && exit 1
  printf 'alpha-high\tAlpha (High)\nalpha-low\tAlpha (Low)\n'
  exit 0 ;;
acp)
  while IFS= read -r line; do
    id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
    result='{}'
    case "$line" in
    *'"method":"session/new"'*)
      if [ -f "$dir/signed-out" ]; then
        echo '{"jsonrpc":"2.0","id":'"$id"',"error":{"code":-32000,"message":"Authentication required"}}'
        continue
      fi
      result='{"sessionId":"s","models":{"currentModelId":"alpha-high","availableModels":[{"modelId":"alpha-high","name":"Alpha (High)"}]},"configOptions":['"$model"','"$(levels "$four")"']}' ;;
    *'"method":"session/set_config_option"'*'"value":"beta"'*)
      [ -f "$dir/flaky" ] && exit 1
      result='{"configOptions":['"$model"','"$(levels "$two")"']}' ;;
    *'"method":"session/set_config_option"'*)
      result='{"configOptions":['"$model"']}' ;;
    esac
    echo '{"jsonrpc":"2.0","id":'"$id"',"result":'"$result"'}'
  done ;;
esac
`

func writeFakeAgyACP(t *testing.T, markers ...string) (cmd Command, calls func() []string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake binary requires a POSIX shell")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "agy")
	writeTestExecutable(t, path, []byte(fakeAgyACP))
	for _, marker := range markers {
		if err := os.WriteFile(filepath.Join(dir, marker), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return NewCommand(path, nil), func() []string {
		raw, _ := os.ReadFile(filepath.Join(dir, "calls"))
		return strings.Fields(string(raw))
	}
}

func TestDiscoverAntigravityOverACP(t *testing.T) {
	cmd, calls := writeFakeAgyACP(t)
	catalog, err := discoverAntigravityCatalog(context.Background(), cmd)
	if err != nil {
		t.Fatal(err)
	}
	if len(catalog.Models) != 3 || catalog.Fallback {
		t.Fatalf("catalog = %+v, want the three base models", catalog)
	}
	alpha, beta, plain := catalog.Models[0], catalog.Models[1], catalog.Models[2]
	if !alpha.Default || alpha.Thinking.DefaultLevel != "high" || alpha.Provider != "antigravity" {
		t.Errorf("default model = %+v", alpha)
	}
	if got := thinkingValues(beta.Thinking); !reflect.DeepEqual(got, []string{"low", "high"}) || beta.Thinking.DefaultLevel != "" {
		t.Errorf("beta levels = %v default %q", got, beta.Thinking.DefaultLevel)
	}
	if plain.Thinking != nil {
		t.Errorf("a model without the option must not borrow levels: %+v", plain.Thinking)
	}
	if slices.Contains(calls(), "models") {
		t.Errorf("calls = %v, ACP alone was enough", calls())
	}
}

func TestDiscoverAntigravityFallsBackToModelsCommand(t *testing.T) {
	for name, marker := range map[string]string{"older agy": "old", "incomplete walk": "flaky"} {
		t.Run(name, func(t *testing.T) {
			cmd, calls := writeFakeAgyACP(t, marker)
			catalog, err := discoverAntigravityCatalog(context.Background(), cmd)
			if err != nil {
				t.Fatal(err)
			}
			if len(catalog.Models) != 1 || catalog.Models[0].ID != "alpha" {
				t.Fatalf("models = %+v, want the grouped `agy models` rows", catalog.Models)
			}
			if marker == "old" && slices.Contains(calls(), "acp") {
				t.Errorf("calls = %v: an agy without the subcommand must never receive `acp`", calls())
			}
		})
	}
}

func TestDiscoverAntigravitySignedOutSaysSo(t *testing.T) {
	cmd, _ := writeFakeAgyACP(t, "signed-out")
	_, err := discoverAntigravityCatalog(context.Background(), cmd)
	if !errors.Is(err, errAntigravitySignedOut) {
		t.Fatalf("err = %v, want signed out", err)
	}
}

func TestDiscoverAntigravityUnreadHelpKeepsCompleteCatalog(t *testing.T) {
	cmd, _ := writeFakeAgyACP(t, "no-help")
	cold, err := discoverAntigravityCatalog(context.Background(), cmd)
	if err != nil {
		t.Fatal(err)
	}
	if !cold.Fallback {
		t.Fatal("a list built without help must stay out of the cache")
	}
	key := discoveryCacheKey("antigravity", cmd)
	storeModelCacheEntry(key, Catalog{Models: []Model{{ID: "complete"}}})
	again, err := discoverAntigravityCatalog(context.Background(), cmd)
	if err != nil {
		t.Fatal(err)
	}
	if !again.Fallback || len(again.Models) != 1 || again.Models[0].ID != "complete" {
		t.Fatalf("catalog = %+v, want the last complete one, unstored", again)
	}
}

// An agy process next to the prompt can make its sign-in time out, so a known
// model is checked against the last catalog whatever its age.
func TestLaunchModelCatalogNeverRunsAgy(t *testing.T) {
	cmd, calls := writeFakeAgyACP(t)
	if _, ok := LaunchModelCatalog("antigravity", cmd, "alpha"); ok {
		t.Fatal("nothing was discovered yet")
	}
	if _, err := ListModels(context.Background(), "antigravity", cmd); err != nil {
		t.Fatal(err)
	}
	before := len(calls())
	restore := modelCacheNow
	t.Cleanup(func() { modelCacheNow = restore })
	for _, age := range []time.Duration{20 * time.Minute, 2 * time.Hour} {
		modelCacheNow = func() time.Time { return time.Now().Add(age) }
		for _, model := range []string{"alpha", "alpha-xhigh", "beta-low"} {
			if _, ok := LaunchModelCatalog("antigravity", cmd, model); !ok {
				t.Errorf("%s at age %s not found", model, age)
			}
		}
		for _, model := range []string{"", "gamma", "beta-xhigh"} {
			if _, ok := LaunchModelCatalog("antigravity", cmd, model); ok {
				t.Errorf("%q must go through discovery", model)
			}
		}
	}
	if len(calls()) != before {
		t.Errorf("calls = %v, want no new agy process", calls()[before:])
	}
}

func TestAntigravityBaseModelNeedsAListedLevel(t *testing.T) {
	catalog := []Model{
		{ID: "alpha", Thinking: &ModelThinking{SupportedLevels: []ThinkingLevel{{Value: "low"}, {Value: "ultra"}}}},
		{ID: "delta-max"},
	}
	for model, want := range map[string]string{
		"alpha-low": "alpha", "alpha-ultra": "alpha",
		"alpha-high": "alpha-high", "delta-max": "delta-max", "other-low": "other-low",
	} {
		if got := antigravityBaseModel(model, catalog); got != want {
			t.Errorf("antigravityBaseModel(%q) = %q, want %q", model, got, want)
		}
	}
}

func TestBuildAntigravityArgsCustomEffort(t *testing.T) {
	for _, custom := range [][]string{{"--effort", "low"}, {"--effort=low"}} {
		for _, model := range []string{"", "alpha"} {
			free := buildAntigravityArgs("/tmp/agy.log", time.Minute, ExecOptions{Model: model, CustomArgs: custom}, false, quietAntigravityLogger())
			if !strings.Contains(strings.Join(free, " "), strings.Join(custom, " ")) {
				t.Errorf("no Thinking level: %v must survive in %v", custom, free)
			}
			set := buildAntigravityArgs("/tmp/agy.log", time.Minute, ExecOptions{Model: model, ThinkingLevel: "high", CustomArgs: custom}, false, quietAntigravityLogger())
			if joined := strings.Join(set, " "); strings.Count(joined, "--effort") != 1 || !strings.Contains(joined, "--effort high") {
				t.Errorf("Thinking level must win over %v: %v", custom, set)
			}
		}
	}
}

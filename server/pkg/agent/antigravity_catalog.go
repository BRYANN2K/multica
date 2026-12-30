package agent

// antigravity_catalog.go reads what the installed agy offers: base models, the
// effort levels of each, and the model a run gets with no --model. Grouping the
// `agy models` rows follows multica-ai/multica#14344.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"os/exec"
	"regexp"
	"slices"
	"strings"
	"time"
)

// acpAuthRequiredCode is the ACP `auth_required` error. It is only read that
// way on session/new: some agents reuse -32000 for other failures later.
const acpAuthRequiredCode = -32000

// Covers agy's start plus one model switch per model, under the server's 60s
// model-list budget with room left for the `agy models` fallback.
const antigravityACPDiscoveryTimeout = 30 * time.Second

// errAntigravitySignedOut reaches the model picker, so it says what to do.
var errAntigravitySignedOut = errors.New("Antigravity CLI is signed out: run `agy` on the runtime's computer and sign in")

func discoverAntigravityModels(ctx context.Context, runtimeCmd Command) ([]Model, error) {
	catalog, err := discoverAntigravityCatalog(ctx, runtimeCmd)
	return catalog.Models, err
}

// discoverAntigravityCatalog asks agy's ACP server first and falls back to
// `agy models` for builds without it. There is deliberately no static list: agy
// silently no-ops on a model it does not know.
func discoverAntigravityCatalog(ctx context.Context, runtimeCmd Command) (Catalog, error) {
	cacheKey := discoveryCacheKey("antigravity", runtimeCmd)
	if runtimeCmd.Path == "" {
		runtimeCmd.Path = "agy"
	}
	if _, err := exec.LookPath(runtimeCmd.Path); err != nil {
		return Catalog{}, nil
	}

	help, helpRead := readAntigravityHelp(ctx, runtimeCmd)
	if !helpRead {
		// Without help the rows cannot be grouped. Fallback keeps this answer
		// out of the cache, so it never replaces a complete catalog.
		if last := lastDiscoveredModels(cacheKey); len(last) > 0 {
			return Catalog{Models: last, Fallback: true}, nil
		}
	}

	signedOut := false
	if help.acp {
		models, err := discoverAntigravityACP(ctx, runtimeCmd)
		if err == nil && len(models) > 0 {
			return Catalog{Models: models, CLIThinkingLevels: help.flag}, nil
		}
		var rpcErr *acpRPCError
		signedOut = errors.As(err, &rpcErr) && rpcErr.Code == acpAuthRequiredCode
		if err != nil {
			slog.Debug("antigravity ACP discovery failed; using `agy models`", "error", err)
		}
	}

	raw, err := runAntigravityModelsCmd(ctx, runtimeCmd)
	if err != nil && len(raw) == 0 {
		if signedOut {
			return Catalog{}, errAntigravitySignedOut
		}
		return Catalog{}, nil
	}
	models := parseAntigravityModels(string(raw))
	if len(models) == 0 {
		return Catalog{}, nil
	}
	return Catalog{
		Models:            groupAntigravityModels(models, help.flag),
		CLIThinkingLevels: help.flag,
		Fallback:          !helpRead,
	}, nil
}

// discoverAntigravityACP reads the base models and switches the throwaway
// session through them for each one's levels. An incomplete walk is an error:
// a model without levels would reject a saved `<base>-<level>` id.
func discoverAntigravityACP(ctx context.Context, runtimeCmd Command) ([]Model, error) {
	models, err := discoverACPModels(ctx, runtimeCmd, acpDiscoveryProvider{
		defaultBin:   "agy",
		clientName:   "multica-model-discovery",
		tmpdirPrefix: "multica-antigravity-discovery-",
		extraEnv:     antigravityMissingDefaults(os.Environ()),
		// models.availableModels repeats each model once per effort level; the
		// `model` config option lists the base models.
		parseModels: func(raw json.RawMessage) ([]Model, error) {
			return parseACPConfigOptionModels(raw), nil
		},
		annotate:         annotateACPThinkingForSessionModel,
		probeModelEffort: true,
		strictErrors:     true,
		timeout:          antigravityACPDiscoveryTimeout,
	})
	if err != nil {
		return nil, err
	}
	for i := range models {
		models[i].Provider = "antigravity"
		// After a switch agy keeps the previous level when the model has it, so
		// only the model the session opened on has a default to report.
		if !models[i].Default && models[i].Thinking != nil {
			models[i].Thinking.DefaultLevel = ""
		}
	}
	return models, nil
}

// LaunchModelCatalog returns the last catalog that names model, without running
// the CLI: an agy probe next to the prompt can make its sign-in time out (#8051).
func LaunchModelCatalog(providerType string, runtimeCmd Command, model string) (Catalog, bool) {
	if providerType != "antigravity" || model == "" {
		return Catalog{}, false
	}
	last := lastDiscoveredModels(discoveryCacheKey(providerType, runtimeCmd))
	if len(last) == 0 || antigravityModelError(model, last) != nil {
		return Catalog{}, false
	}
	return Catalog{Models: last}, true
}

// antigravityBaseModel maps a saved `<base>-<level>` id onto its base model
// when the catalog lists that level; any other id is returned unchanged.
func antigravityBaseModel(model string, catalog []Model) string {
	if slices.ContainsFunc(catalog, func(m Model) bool { return m.ID == model }) {
		return model
	}
	for _, m := range catalog {
		if m.Thinking == nil {
			continue
		}
		for _, level := range m.Thinking.SupportedLevels {
			if m.ID+"-"+level.Value == model {
				return m.ID
			}
		}
	}
	return model
}

func runAntigravityModelsCmd(ctx context.Context, runtimeCmd Command) ([]byte, error) {
	// `agy models` is a local enumeration, so a short cap is plenty; generous
	// enough to absorb cold starts.
	runCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	cmd := runtimeCmd.exec(runCtx, "models")
	hideAgentWindow(cmd)
	// Discovery runs with the daemon's environment (no agent custom_env here),
	// so the auto-update guard has to be injected explicitly.
	cmd.Env = antigravityEnv(cmd.Environ())
	return outputOwned(cmd, runtimeCmd.logger)
}

var (
	antigravityEffortFlagRe    = regexp.MustCompile(`(?m)^\s*--effort(?:[ =\t]|$)`)
	antigravityEffortValuesRe  = regexp.MustCompile(`(?m)--effort\b[^\n(]*\(([^)\n]+)\)`)
	antigravityACPSubcommandRe = regexp.MustCompile(`(?m)^\s+acp\s{2,}\S`)
)

type antigravityEffortHelp struct {
	// flag is the binary's own `--effort` vocabulary, in its order: nil when
	// unknown, empty non-nil when the binary predates `--effort`.
	flag      []string
	supported bool
	// acp is whether the binary has the `acp` subcommand. An older agy could
	// read an unknown argument as a prompt, so it is never tried blind.
	acp bool
}

// readAntigravityHelp reports false when the read was cut short (timeout,
// signal), which says nothing about the binary. One that exits on its own
// without usage has answered: no known levels, no `acp`.
func readAntigravityHelp(ctx context.Context, runtimeCmd Command) (antigravityEffortHelp, bool) {
	runCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	cmd := runtimeCmd.exec(runCtx, "--help")
	hideAgentWindow(cmd)
	cmd.Env = antigravityEnv(cmd.Environ())
	// `agy --help` writes usage to stderr, so capture combined output.
	out, err := combinedOutputOwned(cmd, runtimeCmd.logger)
	// Some binaries exit non-zero on --help while still printing full usage.
	if err != nil && !antigravityEffortFlagRe.Match(out) {
		var exit *exec.ExitError
		answered := runCtx.Err() == nil && errors.As(err, &exit) && exit.Exited()
		return antigravityEffortHelp{}, answered
	}
	return parseAntigravityEffortHelp(string(out)), true
}

func parseAntigravityEffortHelp(helpText string) antigravityEffortHelp {
	help := antigravityEffortHelp{acp: antigravityACPSubcommandRe.MatchString(helpText)}
	if match := antigravityEffortValuesRe.FindStringSubmatch(helpText); len(match) >= 2 {
		for _, raw := range strings.FieldsFunc(match[1], func(r rune) bool { return r == '|' || r == ',' }) {
			value := strings.ToLower(strings.TrimSpace(raw))
			if value != "" && !slices.Contains(help.flag, value) && isValidDynamicThinkingValue(value) {
				help.flag = append(help.flag, value)
			}
		}
		if len(help.flag) > 0 {
			help.supported = true
			return help
		}
	}
	if antigravityEffortFlagRe.MatchString(helpText) {
		help.supported = true
		return help
	}
	help.flag = []string{}
	return help
}

// splitAntigravityEffortVariant reads a `<base>-<level>` row whose label, when
// it has one, ends with the same level in parentheses.
func splitAntigravityEffortVariant(m Model, levels []string) (baseID, baseLabel, level, levelLabel string, ok bool) {
	dash := strings.LastIndexByte(m.ID, '-')
	if dash <= 0 || !slices.Contains(levels, m.ID[dash+1:]) {
		return "", "", "", "", false
	}
	baseID, level = m.ID[:dash], m.ID[dash+1:]
	if m.Label == m.ID {
		return baseID, baseID, level, level, true
	}
	open := strings.LastIndex(m.Label, " (")
	if open <= 0 || !strings.HasSuffix(m.Label, ")") {
		return "", "", "", "", false
	}
	levelLabel = m.Label[open+2 : len(m.Label)-1]
	if !strings.EqualFold(strings.ReplaceAll(levelLabel, " ", ""), level) {
		return "", "", "", "", false
	}
	return baseID, strings.TrimSpace(m.Label[:open]), level, levelLabel, true
}

// groupAntigravityModels collapses the effort rows of one model into one entry.
// levels is the vocabulary `agy --help` prints and gives the order; with none,
// rows stay as they are. A family needs two levels to be collapsed.
func groupAntigravityModels(models []Model, levels []string) []Model {
	if len(levels) == 0 {
		return models
	}
	type family struct {
		label  string
		levels map[string]string // level -> the label agy gives it
	}
	families := map[string]*family{}
	rowFamily := make([]string, len(models))
	for i, m := range models {
		baseID, baseLabel, level, levelLabel, ok := splitAntigravityEffortVariant(m, levels)
		if !ok {
			continue
		}
		f := families[baseID]
		if f == nil {
			f = &family{label: baseLabel, levels: map[string]string{}}
			families[baseID] = f
		}
		f.levels[level] = levelLabel
		rowFamily[i] = baseID
	}

	emitted := map[string]bool{}
	out := make([]Model, 0, len(models))
	for i, m := range models {
		baseID := rowFamily[i]
		if baseID == "" {
			baseID = m.ID
		}
		f := families[baseID]
		if f == nil || len(f.levels) < 2 {
			out = append(out, m)
			continue
		}
		if emitted[baseID] {
			continue
		}
		emitted[baseID] = true
		thinking := &ModelThinking{}
		for _, level := range levels {
			if label, ok := f.levels[level]; ok {
				thinking.SupportedLevels = append(thinking.SupportedLevels, ThinkingLevel{Value: level, Label: label})
			}
		}
		out = append(out, Model{ID: baseID, Label: f.label, Provider: "antigravity", Thinking: thinking})
	}
	return out
}

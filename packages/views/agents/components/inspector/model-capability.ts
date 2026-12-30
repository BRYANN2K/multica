import type { RuntimeModel, RuntimeModelThinkingLevel } from "@multica/core/types";

// Claude Code appends a context-window modifier to some runtime-native model
// IDs (for example, claude-opus-5[1m]). Restrict inheritance to a numeric
// context size so arbitrary bracketed variants remain fail-closed.
const CLAUDE_CONTEXT_WINDOW_TAG = /\[[1-9]\d*[km]\]$/;

// Antigravity models saved before their effort variants were grouped are
// `<base>-<level>`. Only a level the catalog lists for that base matches, as in
// the daemon's antigravityBaseModel.
function findAntigravityVariant(
  models: readonly RuntimeModel[],
  model: string,
): { entry: RuntimeModel; level: RuntimeModelThinkingLevel } | undefined {
  for (const entry of models) {
    const level = entry.thinking?.supported_levels.find(
      (l) => `${entry.id}-${l.value}` === model,
    );
    if (level) return { entry, level };
  }
  return undefined;
}

export function modelIdForCapabilityLookup(
  provider: string,
  model: string,
): string {
  return provider === "claude"
    ? model.replace(CLAUDE_CONTEXT_WINDOW_TAG, "")
    : model;
}

/**
 * Resolves the catalog entry used for capability display and cleanup. The raw
 * model remains the value persisted and sent to the runtime; only this lookup
 * identity is normalized.
 */
export function findModelCapabilityEntry(
  models: readonly RuntimeModel[],
  model: string,
  provider: string,
): RuntimeModel | undefined {
  if (!model) return undefined;
  if (provider === "antigravity") {
    return (
      models.find((entry) => entry.id === model) ??
      findAntigravityVariant(models, model)?.entry
    );
  }
  const lookupId = modelIdForCapabilityLookup(provider, model);
  // Normalize the catalog side too. Claude discovery reports what the CLI
  // would really run, tag included (`claude-opus-5[1m]`), so comparing a
  // stripped query against raw catalog ids would miss the entry for the very
  // model the user just picked — and hiding a model's own effort picker is how
  // that failure would show up (MUL-6961). Mirrors the daemon's lookup in
  // ValidateThinkingLevelWith.
  return models.find(
    (entry) => modelIdForCapabilityLookup(provider, entry.id) === lookupId,
  );
}

/**
 * The effort level a legacy Antigravity model ID carries
 * (`gemini-4-neon-high` -> High), when the resolved entry lists it.
 */
export function antigravityInheritedThinkingLevel(
  entry: RuntimeModel | undefined,
  model: string,
  provider: string,
): RuntimeModelThinkingLevel | undefined {
  if (provider !== "antigravity" || !entry || entry.id === model) {
    return undefined;
  }
  return findAntigravityVariant([entry], model)?.level;
}

/**
 * Providers whose protocol refuses a reasoning-capable model selection that
 * carries no level: zcode's session/create answers -32603 "Reasoning level is
 * required" (verified against the 0.16.9 binary), so the empty
 * "no override / follow CLI config" thinking_level is not a launchable state
 * there. The UI must persist an explicit level — the catalog's
 * `default_level` stands in until the user picks one.
 */
export function thinkingLevelRequiredForProvider(provider: string): boolean {
  return provider === "zcode";
}

import { defaultStorage } from "@multica/core/platform";

const KEPT = 3;
const keyOf = (provider: string) => `multica_recent_models:${provider}`;

/** The models last picked for a provider on this device, newest first. */
export function recentModels(provider: string): string[] {
  try {
    const value: unknown = JSON.parse(defaultStorage.getItem(keyOf(provider)) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(0, KEPT) : [];
  } catch {
    return [];
  }
}

export function rememberModel(provider: string, model: string): void {
  const next = [model, ...recentModels(provider).filter((id) => id !== model)].slice(0, KEPT);
  defaultStorage.setItem(keyOf(provider), JSON.stringify(next));
}

const namesKey = (provider: string) => `multica_model_names:${provider}`;

function names(provider: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(defaultStorage.getItem(namesKey(provider)) ?? "{}");
    return value && typeof value === "object" ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** The name a model had the last time its list was read, so a machine that is off does not show an id. */
export function modelName(provider: string, model: string): string | undefined {
  const name = names(provider)[model];
  return typeof name === "string" ? name : undefined;
}

export function rememberModelNames(provider: string, models: readonly { id: string; label: string }[]): void {
  if (models.length === 0) return;
  const next = { ...names(provider) };
  for (const model of models) if (model.label) next[model.id] = model.label;
  defaultStorage.setItem(namesKey(provider), JSON.stringify(next));
}

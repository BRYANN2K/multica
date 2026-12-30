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

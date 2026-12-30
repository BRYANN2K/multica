/** Readers for the config an agent writes: what does not fit is left out, never guessed. */
export const textOf = (value: unknown): string | null =>
  typeof value === "string" ? value.trim() || null : typeof value === "number" && Number.isFinite(value) ? String(value) : null;

export const numberOf = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

export const recordOf = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export const webUrl = (value: unknown): string | null => (typeof value === "string" && /^https?:\/\//i.test(value) ? value : null);

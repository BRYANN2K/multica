/** Durations and counts in the reader's language. */

export function durationText(seconds: number | null | undefined, locale: string): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "";
  const unit = (value: number, name: Intl.NumberFormatOptions["unit"], digits = 0) =>
    new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: "short", maximumFractionDigits: digits }).format(value);
  if (seconds < 60) return unit(Math.round(seconds), "second");
  if (seconds < 3600) return unit(Math.round(seconds / 60), "minute");
  if (seconds < 86_400) return unit(seconds / 3600, "hour", 1);
  return unit(seconds / 86_400, "day", 1);
}

export function sinceSeconds(iso: string, now = Date.now()): number | null {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? Math.max(0, (now - at) / 1000) : null;
}

export const countText = (value: number, locale: string) =>
  new Intl.NumberFormat(locale, value >= 10_000 ? { notation: "compact", maximumFractionDigits: 1 } : {}).format(value);

/** The hue of an agent's light: its own when chosen, else one made from the name. */
export function hueOf(agent: { name: string; light?: unknown } | undefined): number {
  const chosen = (agent?.light as { hue?: number } | null | undefined)?.hue;
  if (typeof chosen === "number") return ((chosen % 360) + 360) % 360;
  let hash = 2166136261;
  for (const char of (agent?.name ?? "").toLocaleLowerCase()) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  return Math.abs(hash) % 360;
}

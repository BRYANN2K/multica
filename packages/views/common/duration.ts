"use client";

import { useMemo } from "react";
import { useT } from "../i18n";

export type DurationUnit = "under_second" | "seconds" | "minutes" | "hours" | "days";
/** Writes one part of a duration in the reader's language. */
export type DurationWords = (unit: DurationUnit, value: string) => string;

/**
 * The one way a duration is written: `45s`, `12m 05s`, `8h 20m`, `2d 3h` in
 * English, with each language's own units.
 *
 * Two units at most. The second one is padded under a day and never dropped, so
 * a clock that runs does not change width under the pointer.
 */
export function formatDuration(ms: number, words: DurationWords): string {
  if (!Number.isFinite(ms) || ms < 1_000) return words("under_second", "");
  const seconds = Math.floor(ms / 1_000);
  if (seconds < 60) return words("seconds", `${seconds}`);
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${words("minutes", `${minutes}`)} ${words("seconds", pad(seconds % 60))}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${words("hours", `${hours}`)} ${words("minutes", pad(minutes % 60))}`;
  return `${words("days", `${Math.floor(hours / 24)}`)} ${words("hours", `${hours % 24}`)}`;
}

/** The time gone since an instant, or "" when there is none to count from. */
export function formatSince(from: string | number | null | undefined, now: number, words: DurationWords): string {
  if (from === null || from === undefined || from === "") return "";
  const start = typeof from === "number" ? from : Date.parse(from);
  return Number.isFinite(start) ? formatDuration(Math.max(0, now - start), words) : "";
}

/** Both, in the language on screen. */
export function useDurationFormat() {
  const { t } = useT("common");
  return useMemo(() => {
    const words: DurationWords = (unit, value) => t(($) => $.duration[unit], { value });
    return {
      words,
      formatDuration: (ms: number) => formatDuration(ms, words),
      formatSince: (from: string | number | null | undefined, now: number) => formatSince(from, now, words),
    };
  }, [t]);
}

const pad = (n: number) => String(n).padStart(2, "0");

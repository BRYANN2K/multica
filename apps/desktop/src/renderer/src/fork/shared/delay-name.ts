import { useCallback } from "react";
import { useT } from "@multica/views/i18n";

/** "30 seconds", "5 minutes": a delay in the words of the language. */
export function delayName(seconds: number, language: string): string {
  const minutes = seconds / 60;
  const [value, unit] = Number.isInteger(minutes) && minutes > 0 ? [minutes, "minute"] : [seconds, "second"];
  return new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }).format(value);
}

export function useDelayName(): (seconds: number) => string {
  const { i18n } = useT("workbench");
  const language = i18n.language;
  return useCallback((seconds) => delayName(seconds, language), [language]);
}

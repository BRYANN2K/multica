import { useCallback } from "react";
import { useT } from "@multica/views/i18n";

/** "30 seconds", "5 minutes", "1 hour": a delay in the words of the language. */
export function delayName(seconds: number, language: string): string {
  const [value, unit] =
    seconds >= 3600 && seconds % 3600 === 0
      ? [seconds / 3600, "hour"]
      : seconds >= 60 && seconds % 60 === 0
        ? [seconds / 60, "minute"]
        : [seconds, "second"];
  return new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }).format(value);
}

export function useDelayName(): (seconds: number) => string {
  const { i18n } = useT("workbench");
  const language = i18n.language;
  return useCallback((seconds) => delayName(seconds, language), [language]);
}

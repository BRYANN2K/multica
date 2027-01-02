"use client";

// What a model and its effort are called, wherever one is named: the chips, the
// Models table, the dialog and the automations. What a machine reports is made
// short; an id is never shown as it is.

import { useCallback } from "react";
import { providerDisplayName } from "@multica/core/runtimes";
import { useT } from "../i18n";
import { shortModelName } from "../issues/components/issue-run-timeline";

/** An id as a name, for a family nothing else knows: `some-model-2-1` reads "Some Model 2.1". */
function spelled(id: string): string {
  return id
    .replace(/^.*\//, "")
    .replace(/\[[^\]]*\]$/, "")
    .replace(/-\d{8}$/, "")
    .replace(/(\d)[-_](?=\d)/g, "$1.")
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/** The short name of a model: "Opus 5.6". Without one, the tool that picks it. */
export function modelLabel(provider: string, model: string, reported?: string): string {
  const tool = providerDisplayName(provider);
  // Some machines report the id as the label.
  const label = reported?.trim() && /[\sA-Z]/.test(reported.trim()) ? reported.trim() : "";
  if (!label) {
    if (!model) return reported?.trim() || tool;
    const short = shortModelName(model);
    return short === model ? spelled(model) : short;
  }
  // The logo beside it names the tool already; a bare number would name nothing.
  const rest = label.toLowerCase().startsWith(`${tool.toLowerCase()} `) ? label.slice(tool.length + 1).trim() : "";
  return /^\p{L}/u.test(rest) ? rest : label;
}

const LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
type Level = (typeof LEVELS)[number];

/** An effort level in the app's language; one it does not know keeps the word its tool gives. */
export function useEffortName(): (value: string | null | undefined, reported?: string) => string {
  const { t } = useT("model");
  return useCallback(
    (value, reported) => {
      if (!value) return "";
      return (LEVELS as readonly string[]).includes(value) ? t(($) => $.setting.level[value as Level]) : reported || value;
    },
    [t],
  );
}

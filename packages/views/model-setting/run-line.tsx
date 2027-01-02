"use client";

/** Which model worked on a run, and why it is not the one that was chosen. */

import type { AgentTask, ModelSwitch } from "@multica/core/types";
import { providerDisplayName } from "@multica/core/runtimes";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";
import { ProviderLogo } from "../runtimes/components/provider-logo";

const REASONS: Record<string, "quota" | "outage" | "access" | "refusal"> = {
  "agent_error.provider_quota_limit": "quota",
  "agent_error.provider_capacity_or_rate_limit": "outage",
  "agent_error.provider_server_error": "outage",
  "agent_error.provider_auth_or_access": "access",
  "agent_error.model_not_found_or_unavailable": "access",
  "agent_error.runtime_missing_executable": "access",
  "agent_error.provider_content_filter": "refusal",
};

type Worked = { provider?: string; model: string };
const name = (row: Worked) => row.model || providerDisplayName(row.provider ?? "");

/** The model a run worked with: what the daemon said, else the one that wrote the most. */
function workedModel(task: AgentTask): Worked | undefined {
  const ran = task.run_model?.ran;
  if (ran?.model) return ran;
  const used = [...(task.usage ?? [])].sort((a, b) => b.output_tokens - a.output_tokens)[0];
  return used ? { provider: used.provider, model: used.model } : ran;
}

export function RunModelLine({ task, className }: { task: AgentTask; className?: string }) {
  const { t, i18n } = useT("model");
  const info = task.run_model;
  const worked = task.status === "queued" ? undefined : workedModel(task);
  const notes: string[] = [];
  if (info?.wait_until) {
    const time = new Date(info.wait_until).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" });
    notes.push(t(($) => $.setting.run.waits, { time }));
  }
  for (const change of info?.switches ?? ([] as ModelSwitch[])) {
    const reason = t(($) => $.setting.run.reason[REASONS[change.reason] ?? "other"]);
    notes.push(t(($) => $.setting.run.switched, { model: name(change), reason }));
  }
  if (info?.check === "other") notes.push(t(($) => $.setting.run.other_model));
  if (info?.check === "same") notes.push(t(($) => $.setting.run.same_model));
  if (info?.ignored === "old_daemon") notes.push(t(($) => $.setting.run.ignored_old));
  if (!worked && !notes.length) return null;
  const warns = !!info?.wait_until || !!info?.ignored || info?.check === "same" || !!info?.switches?.length;
  const line = notes.join(" · ");
  return (
    <span data-slot="run-model" className={cn("flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground", className)}>
      {worked?.provider && <ProviderLogo provider={worked.provider} className="size-3 shrink-0" />}
      {worked && <span className="shrink-0">{name(worked)}</span>}
      {line && <span className={cn("min-w-0 truncate", warns && "text-warning")} title={line}>{line}</span>}
    </span>
  );
}

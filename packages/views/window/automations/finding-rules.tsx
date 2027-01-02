"use client";

/** What an automation does when it finds something. */

import { useId, useState, type ReactNode } from "react";
import { useUpdateAutopilot } from "@multica/core/autopilots";
import { FINDING_SEVERITIES, useSetFindingPolicy } from "@multica/core/autopilots/watch";
import { isImeComposing } from "@multica/core/utils";
import type { Autopilot, FindingPolicy, FindingPolicyPatch, FindingSeverity } from "@multica/core/types";
import { Bell, Copy, FilePlus2, ListOrdered, type IconComponent } from "@multica/ui/icons";
import { Switch } from "@multica/ui/components/ui/switch";
import { useT } from "../../i18n";
import { useSaveFailed } from "./words";

/** The server's own ceiling (`MaxFindingCap`). */
const MAX_CAP = 50;

export function FindingRules({
  autopilot,
  policy,
  canWrite,
}: {
  autopilot: Autopilot;
  policy: FindingPolicy;
  canWrite: boolean;
}) {
  const { t } = useT("automations");
  const update = useUpdateAutopilot();
  const save = useSetFindingPolicy(autopilot.id);
  const failed = useSaveFailed();
  const onlyFindings = autopilot.execution_mode === "findings";
  const set = (patch: FindingPolicyPatch) => void save.mutateAsync(patch).catch(failed);
  const busy = save.isPending;

  return (
    <div className="divide-y overflow-hidden rounded-card border bg-card shadow-surface">
      <Rule
        icon={FilePlus2}
        title={t(($) => $.found.only)}
        note={
          onlyFindings
            ? t(($) => $.found.only_note)
            : autopilot.execution_mode === "run_only"
              ? t(($) => $.found.never_note)
              : t(($) => $.found.always_note)
        }
      >
        {(labels) => (
          <Switch
            {...labels}
            checked={onlyFindings}
            disabled={!canWrite || update.isPending}
            onCheckedChange={(on) =>
              void update
                .mutateAsync({ id: autopilot.id, execution_mode: on ? "findings" : "create_issue" })
                .catch(failed)
            }
          />
        )}
      </Rule>
      {onlyFindings && (
        <>
          <Rule icon={Copy} title={t(($) => $.found.complete)} note={t(($) => $.found.complete_note)}>
            {(labels) => (
              <Switch
                {...labels}
                checked={policy.update_open}
                disabled={!canWrite || busy}
                onCheckedChange={(update_open) => set({ update_open })}
              />
            )}
          </Rule>
          <Rule
            icon={ListOrdered}
            title={t(($) => $.found.cap, { count: policy.cap })}
            note={t(($) => $.found.cap_note)}
          >
            {(labels) => <Cap key={policy.cap} {...labels} value={policy.cap} disabled={!canWrite || busy} onSave={(cap) => set({ cap })} />}
          </Rule>
          <Rule
            icon={Bell}
            title={t(($) => $.found.tell)}
            note={t(($) => $.found.tell_note)}
            extra={
              policy.notify_me && (
                <SeverityChoice
                  value={policy.urgent_from}
                  disabled={!canWrite || busy}
                  onChange={(urgent_from) => set({ urgent_from })}
                />
              )
            }
          >
            {(labels) => (
              <Switch
                {...labels}
                checked={policy.notify_me}
                disabled={!canWrite || busy}
                onCheckedChange={(notify) => set({ notify })}
              />
            )}
          </Rule>
        </>
      )}
    </div>
  );
}

function Rule({
  icon: Icon,
  title,
  note,
  extra,
  children,
}: {
  icon: IconComponent;
  title: string;
  note: string;
  extra?: ReactNode;
  children: (labels: { "aria-labelledby": string; "aria-describedby": string }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-h-14 items-center gap-3 px-4 py-2">
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col">
        <span id={`${id}-title`} className="text-label">
          {title}
        </span>
        <span id={`${id}-note`} className="text-caption text-muted-foreground">
          {note}
        </span>
      </div>
      {extra}
      {children({ "aria-labelledby": `${id}-title`, "aria-describedby": `${id}-note` })}
    </div>
  );
}

function Cap({
  value,
  disabled,
  onSave,
  ...labels
}: {
  value: number;
  disabled: boolean;
  onSave: (value: number) => void;
  "aria-labelledby": string;
  "aria-describedby": string;
}) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const next = Math.round(Number(text));
    if (!text.trim() || !Number.isFinite(next) || next < 1) return setText(String(value));
    const kept = Math.min(next, MAX_CAP);
    setText(String(kept));
    if (kept !== value) onSave(kept);
  };
  return (
    <input
      {...labels}
      type="text"
      inputMode="numeric"
      value={text}
      disabled={disabled}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (isImeComposing(event)) return;
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          const next = (Number(text) || value) + (event.key === "ArrowUp" ? 1 : -1);
          setText(String(Math.max(1, Math.min(MAX_CAP, next))));
        }
      }}
      className="-mr-1.5 h-7 w-10 shrink-0 rounded-md border border-transparent bg-transparent px-1.5 text-right text-label text-muted-foreground tabular-nums outline-none transition-colors enabled:hover:border-input focus:border-input focus:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
    />
  );
}

function SeverityChoice({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (value: string) => void }) {
  const { t } = useT("automations");
  // A severity of a newer server keeps its place in the list, in its own word.
  const known = FINDING_SEVERITIES.includes(value as FindingSeverity);
  return (
    <select
      aria-label={t(($) => $.found.tell_from)}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      className="h-7 shrink-0 cursor-pointer rounded-md border border-transparent bg-transparent px-1 text-caption text-muted-foreground outline-none transition-colors enabled:hover:border-input focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
    >
      {!known && <option value={value}>{value}</option>}
      {FINDING_SEVERITIES.map((severity) => (
        <option key={severity} value={severity}>
          {t(($) => $.severity_from[severity])}
        </option>
      ))}
    </select>
  );
}

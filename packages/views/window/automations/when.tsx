"use client";

/** What starts an automation: said in one line, and changed in one dialog. */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCreateAutopilotTrigger } from "@multica/core/autopilots/mutations";
import { useWorkspaceId } from "@multica/core/hooks";
import { stepName } from "@multica/core/factory/step-name";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import type { Autopilot, AutomationAppEvent, AutopilotTrigger } from "@multica/core/types";
import { Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@multica/ui/components/ui/select";
import { useAppEventWords } from "../../autopilots/components/app-event-words";
import { AddTriggerDialog, TriggerRow } from "../../autopilots/components/autopilot-detail-page";
import { useScheduleSummary } from "../../autopilots/components/routine-summary";
import { useStatusLabel } from "../../issues/utils/status-label";
import { useT } from "../../i18n";
import { useSaveFailed } from "./words";

/** When an automation runs, in one line. */
export function useWhenWords() {
  const { t } = useT("automations");
  const { t: tAutopilots } = useT("autopilots");
  const schedule = useScheduleSummary();
  const eventWords = useAppEventWords();
  return (autopilot: Autopilot, events: readonly AutomationAppEvent[] = []) => {
    const kinds = autopilot.trigger_kinds ?? [];
    return (
      [
        schedule(autopilot, null).schedule,
        ...events.map(eventWords),
        // An older server does not say which event.
        kinds.includes("event") && events.length === 0 && t(($) => $.event.other),
        kinds.includes("webhook") && tAutopilots(($) => $.automation.routines.webhook),
        kinds.includes("api") && tAutopilots(($) => $.automation.routines.api),
      ]
        .filter(Boolean)
        .join(" · ") || t(($) => $.when.by_hand)
    );
  };
}

export function WhenDialog({
  autopilot,
  triggers,
  canWrite,
  resumeAt,
  onClose,
}: {
  autopilot: Autopilot;
  triggers: readonly AutopilotTrigger[];
  canWrite: boolean;
  resumeAt: string | null;
  onClose: () => void;
}) {
  const { t } = useT("automations");
  const [adding, setAdding] = useState<"time" | "event" | null>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(($) => $.when.title)}</DialogTitle>
        </DialogHeader>
        {triggers.length === 0 ? (
          <p className="text-label text-muted-foreground">{t(($) => $.when.none)}</p>
        ) : (
          <div className="min-w-0 divide-y rounded-card border">
            {triggers.map((trigger) => (
              <TriggerRow
                key={trigger.id}
                trigger={trigger}
                autopilotId={autopilot.id}
                canWrite={canWrite}
                autopilotActive={autopilot.status === "active"}
                resumeAt={resumeAt}
              />
            ))}
          </div>
        )}
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setAdding("time")}>
              <Plus aria-hidden />
              {t(($) => $.when.add_time)}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAdding("event")}>
              <Plus aria-hidden />
              {t(($) => $.when.add_event)}
            </Button>
          </div>
        )}
        {adding === "time" && (
          <AddTriggerDialog open onOpenChange={(open) => !open && setAdding(null)} autopilotId={autopilot.id} />
        )}
        {adding === "event" && <AppEventDialog autopilotId={autopilot.id} onClose={() => setAdding(null)} />}
      </DialogContent>
    </Dialog>
  );
}

const ANY = "any";

function AppEventDialog({ autopilotId, onClose }: { autopilotId: string; onClose: () => void }) {
  const { t } = useT("automations");
  const wsId = useWorkspaceId();
  const labelOf = useStatusLabel(wsId);
  const catalog = useIssueStatuses(wsId);
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data ?? [];
  const create = useCreateAutopilotTrigger();
  const failed = useSaveFailed();
  const [type, setType] = useState("step_reached");
  const [workflowId, setWorkflowId] = useState(ANY);
  const [statusKey, setStatusKey] = useState<string | null>(null);

  const workflow = workflows.find((w) => w.id === workflowId);
  const keys = workflow
    ? workflow.steps.map((step) => step.status_key)
    : catalog.statuses.filter((s) => !s.archived_at).map((s) => s.key);
  const step = statusKey && keys.includes(statusKey) ? statusKey : null;
  const types = { step_reached: t(($) => $.when.event_step), release_merged: t(($) => $.when.event_release) };
  const ready = type === "release_merged" || !!step;

  const save = () =>
    create
      .mutateAsync({
        autopilotId,
        kind: "event",
        app_event:
          type === "release_merged"
            ? { type }
            : { type, status_key: step!, ...(workflow ? { workflow_id: workflow.id } : {}) },
      })
      .then(onClose, failed);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t(($) => $.when.add_event)}</DialogTitle>
        </DialogHeader>
        <Field label={t(($) => $.when.event_what)} value={type} onChange={setType} items={types} />
        {type === "step_reached" && (
          <>
            <Field
              label={t(($) => $.when.event_workflow)}
              value={workflowId}
              onChange={setWorkflowId}
              items={{ [ANY]: t(($) => $.when.event_any_workflow), ...Object.fromEntries(workflows.map((w) => [w.id, w.name])) }}
            />
            <Field
              label={t(($) => $.when.event_which_step)}
              value={step}
              onChange={setStatusKey}
              items={Object.fromEntries(keys.map((key) => [key, stepName(workflow, key, labelOf(key))]))}
            />
          </>
        )}
        <p className="text-caption text-muted-foreground">{t(($) => $.when.event_note)}</p>
        <DialogFooter>
          <Button size="sm" disabled={!ready || create.isPending} onClick={() => void save()}>
            {t(($) => $.when.add)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  value,
  onChange,
  items,
}: {
  label: string;
  value: string | null;
  onChange: (value: string) => void;
  items: Record<string, string>;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-caption font-medium text-muted-foreground">
      {label}
      <Select items={items} value={value} onValueChange={(next) => next && onChange(next)}>
        <SelectTrigger aria-label={label} className="w-full text-foreground">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {Object.entries(items).map(([key, name]) => (
            <SelectItem key={key} value={key}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

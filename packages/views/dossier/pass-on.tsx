"use client";

/**
 * The decision at the end of a dossier: what would leave, then what its
 * workflow and the project's pipeline allow. It can go on to one or several
 * studios, back for more work, aside, or be dropped. Opened from the centre,
 * the frame's header and the chat; all three show this.
 */

import { useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { dossierContract, dossierLeaving, isDossier, parseDossier, type Leaving } from "@multica/core/dossier";
import { issueHandoffsOptions, usePassIssue } from "@multica/core/handoffs";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowListOptions } from "@multica/core/issue-workflows";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { useUpdateIssue } from "@multica/core/issues/mutations";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { useSendBackStore } from "@multica/core/panel";
import { useIsGuest } from "@multica/core/permissions";
import { stepExits } from "@multica/core/projects/plan";
import type { FactoryWorkflow, HandoffIssueRef, Issue, IssueStatus } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ArrowRight, Undo2 } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { FactorySelect } from "../factory/select";
import { useT } from "../i18n";
import { useTaskWorkflow } from "../issues/components/task-flow";
import { useStatusLabel } from "../issues/utils/status-label";
import { StepMark } from "../window/task-frame/step-mark";
import type { Studio } from "../window/studio/use-studios";
import { TaskLink } from "./findings";
import { usePipelineStudios } from "./use-studio";

/** What would leave, in a few lines. */
export function LeavingSummary({ leaving }: { leaving: Leaving }) {
  const { t } = useT("dossier");
  const line = (body: string) => body.replace(/(\*\*|__|`)(.+?)\1/g, "$2").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^\s*[-*]\s+/gm, "").replace(/\s*\n+\s*/g, " · ");
  const rows: { key: string; label: string; value: React.ReactNode; warn?: boolean }[] = [
    // First: the list scrolls, and this is what a person should not miss.
    ...(leaving.contested.length > 0
      ? [
          {
            key: "contested",
            label: t(($) => $.pass.contested),
            value: (
              <ul className="flex flex-col gap-1">
                {leaving.contested.map((c, i) => (
                  <li key={i} dir="auto" className="break-words">{t(($) => $.pass.contested_by, { section: c.section, name: c.by, text: c.text })}</li>
                ))}
              </ul>
            ),
            warn: true,
          },
        ]
      : []),
    ...(leaving.criteria.length > 0
      ? [
          {
            key: "criteria",
            label: t(($) => $.pass.criteria, { count: leaving.criteria.length }),
            value: (
              <ul className="flex flex-col gap-1">
                {leaving.criteria.map((c, i) => (
                  <li key={`${c.number}:${i}`} className="break-words">
                    <b className="font-semibold tabular-nums">{c.number}</b> <span dir="auto">{c.text}</span>
                  </li>
                ))}
              </ul>
            ),
          },
        ]
      : [{ key: "criteria", label: t(($) => $.pass.criteria, { count: 0 }), value: t(($) => $.pass.no_criteria), warn: true }]),
    ...leaving.decided.map((d, i) => ({ key: `d${i}`, label: d.section, value: [d.choice, d.reason].filter(Boolean).join(" · ") })),
    ...leaving.texts.map((s) => ({ key: s.key, label: s.title, value: <span className="line-clamp-2">{line(s.body)}</span> })),
    ...(leaving.unchecked.length > 0
      ? [{ key: "unchecked", label: t(($) => $.pass.unchecked), value: leaving.unchecked.join(" · "), warn: true }]
      : []),
    ...(leaving.open.length > 0 ? [{ key: "open", label: t(($) => $.pass.open), value: leaving.open.join(", "), warn: true }] : []),
    ...(leaving.empty.length > 0 ? [{ key: "empty", label: t(($) => $.pass.empty), value: leaving.empty.join(", "), warn: true }] : []),
  ];
  return (
    <dl aria-label={t(($) => $.pass.leaves)} className="max-h-72 min-w-0 divide-y overflow-y-auto rounded-lg border text-label">
      {rows.map((row) => (
        <div key={row.key} className="grid min-w-0 grid-cols-[8.5rem_minmax(0,1fr)] gap-3 px-3 py-2">
          <dt dir="auto" className="min-w-0 break-words text-muted-foreground">{row.label}</dt>
          <dd dir="auto" className={cn("min-w-0 break-words", row.warn && "text-warning")}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The other studios of the task's pipeline, with the task already made in each. */
function useOnward(issue: Issue) {
  const wsId = useWorkspaceId();
  const own = useTaskWorkflow(issue);
  const { studios } = usePipelineStudios(issue.project_id);
  const made = useQuery(issueHandoffsOptions(wsId, issue.id)).data;
  const here = studios.findIndex((s) => s.workflowId === own?.id);
  const others = studios.filter((_, i) => i !== here);
  return {
    workflow: own,
    /** False when the task is in none of its project's studios: it has nowhere to be passed from. */
    inPipeline: here >= 0,
    others,
    next: here >= 0 ? studios[here + 1] : undefined,
    supported: made?.supported !== false,
    taskIn: (studio: Studio): HandoffIssueRef | undefined =>
      made?.came_out.find((l) => l.kind === "passed" && l.to_studio?.workflow_id === studio.workflowId)?.target,
  };
}

export function PassOn({ issue, onDone }: { issue: Issue; onDone?: () => void }) {
  const { t } = useT("dossier");
  const wsId = useWorkspaceId();
  const stepName = useStatusLabel(wsId);
  const { categoryOf, isParked } = useIssueStatuses(wsId);
  const workflows = useQuery(issueWorkflowListOptions(wsId)).data as FactoryWorkflow[] | undefined;
  const { workflow, inPipeline, others, next, supported, taskIn } = useOnward(issue);
  const pass = usePassIssue(issue.id);
  const update = useUpdateIssue();
  const askSendBack = useSendBackStore((s) => s.ask);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const [lanes, setLanes] = useState<Record<string, string>>({});
  /** By studio: made in this opening, before the links are read again. */
  const [done, setDone] = useState<Record<string, HandoffIssueRef>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});

  const leaving = dossierLeaving(parseDossier(issue.description).sections);
  const made = (studio: Studio) => done[studio.key] ?? taskIn(studio);
  const chosen = others.filter((s) => !made(s) && (picked ?? (next ? [next.key] : [])).includes(s.key));
  const isAside = (status: string) => categoryOf(status) === "closed";
  const { back } = stepExits(workflow, issue.status, isAside);
  const steps = (workflow?.steps ?? []).filter((s) => s.status_key !== issue.status);
  const aside = steps.find((s) => isParked(s.status_key))?.status_key;
  const drop = steps.find((s) => isAside(s.status_key))?.status_key;
  const move = (status: string) =>
    void update
      .mutateAsync({ id: issue.id, status: status as IssueStatus })
      .then(onDone, (error: unknown) => toast.error(t(($) => $.pass.move_failed), { description: clientErrorMessage(error) }));

  const go = async () => {
    if (sending.current || chosen.length === 0) return;
    sending.current = true;
    setBusy(true);
    setFailed({});
    const contract = dossierContract(leaving, workflow?.contract_fields);
    // One after the other: a refusal by one studio stops none of the others, and what was made stays made.
    for (const studio of chosen) {
      try {
        const { link } = await pass.mutateAsync({
          workflow_id: studio.workflowId,
          contract,
          ...(lanes[studio.key] ? { lane_key: lanes[studio.key] } : {}),
        });
        setDone((was) => ({ ...was, [studio.key]: link.target }));
      } catch (error) {
        setFailed((was) => ({ ...was, [studio.key]: clientErrorMessage(error) || t(($) => $.pass.failed) }));
      }
    }
    sending.current = false;
    setBusy(false);
  };

  return (
    <div data-slot="dossier-pass-on" className="flex min-w-0 flex-col gap-3">
      <LeavingSummary leaving={leaving} />
      {others.length > 0 && inPipeline && supported && (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1.5 text-label font-medium">{t(($) => $.pass.to)}</legend>
          {others.map((studio) => {
            const task = made(studio);
            const studioLanes = workflows?.find((w) => w.id === studio.workflowId)?.lanes ?? [];
            const on = chosen.includes(studio);
            return (
              <div key={studio.key} className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-2 gap-y-1" style={{ "--studio": studio.color ?? "var(--foreground)" } as CSSProperties}>
                <label className="flex min-w-0 items-center gap-2 text-label">
                  <Checkbox
                    checked={on || !!task}
                    disabled={busy || !!task}
                    onCheckedChange={(value) =>
                      setPicked([...chosen.map((s) => s.key).filter((key) => key !== studio.key), ...(value ? [studio.key] : [])])
                    }
                  />
                  <StepMark statusKey={studio.key} category={studio.category} icon={studio.icon} className="size-3.5 shrink-0 text-(--studio)" />
                  <span dir="auto" className="min-w-0 truncate">{studio.label}</span>
                </label>
                {on && studioLanes.length > 1 && (
                  <FactorySelect
                    label={t(($) => $.pass.lane, { name: studio.label })}
                    value={lanes[studio.key] ?? ""}
                    disabled={busy}
                    onChange={(key) => setLanes((was) => ({ ...was, [studio.key]: key }))}
                    options={[{ value: "", label: t(($) => $.pass.lane_default) }, ...studioLanes.map((l) => ({ value: l.key, label: l.name }))]}
                    className="ml-auto max-w-44"
                  />
                )}
                {task && (
                  <span className="ml-auto flex items-center gap-1.5 text-caption text-muted-foreground">
                    {t(($) => $.pass.made)} <TaskLink task={task} />
                  </span>
                )}
                {failed[studio.key] && <p role="alert" className="basis-full text-caption text-destructive">{failed[studio.key]}</p>}
              </div>
            );
          })}
        </fieldset>
      )}
      {(!inPipeline || others.length === 0) && <p className="text-caption text-muted-foreground">{t(($) => $.pass.no_pipeline)}</p>}
      {inPipeline && !supported && <p className="text-caption text-muted-foreground">{t(($) => $.pass.unsupported)}</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {drop && (
          <Button size="sm" variant="ghost" disabled={busy || update.isPending} onClick={() => move(drop)}>{t(($) => $.pass.drop)}</Button>
        )}
        {aside && (
          <Button size="sm" variant="ghost" disabled={busy || update.isPending} onClick={() => move(aside)}>{t(($) => $.pass.aside)}</Button>
        )}
        {back && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy || update.isPending}
            onClick={() => {
              onDone?.();
              askSendBack(issue.id, back as IssueStatus);
            }}
          >
            <Undo2 aria-hidden />
            {t(($) => $.pass.rework, { step: stepName(back) })}
          </Button>
        )}
        {inPipeline && others.length > 0 && supported && (
          <Button size="sm" className="ml-auto" disabled={busy || chosen.length === 0} onClick={() => void go()}>
            {busy ? <Spinner className="size-3.5" /> : <ArrowRight aria-hidden />}
            {chosen.length === 1 ? t(($) => $.pass.go_to, { studio: chosen[0]!.label }) : t(($) => $.pass.go, { count: chosen.length })}
          </Button>
        )}
      </div>
    </div>
  );
}

function PassOnDialog({ issue, onClose }: { issue: Issue; onClose: () => void }) {
  const { t } = useT("dossier");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t(($) => $.pass.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.pass.lead)}</DialogDescription>
        </DialogHeader>
        <PassOn issue={issue} onDone={onClose} />
      </DialogContent>
    </Dialog>
  );
}

/**
 * The button that opens the decision, for the frame's header and the chat's
 * card. Nothing for a guest, or for a task without a dossier.
 */
export function PassOnButton({ issueId, variant = "default", className }: { issueId: string; variant?: "default" | "outline"; className?: string }) {
  const { t } = useT("dossier");
  const wsId = useWorkspaceId();
  const guest = useIsGuest(wsId);
  const { data: issue } = useQuery(issueDetailOptions(wsId, issueId));
  const [open, setOpen] = useState(false);
  if (!issue || guest || !isDossier(issue.description)) return null;
  return (
    <>
      <Button size="sm" variant={variant} className={className} onClick={() => setOpen(true)}>
        <ArrowRight aria-hidden />
        {t(($) => $.pass.open_dialog)}
      </Button>
      {open && <PassOnDialog issue={issue} onClose={() => setOpen(false)} />}
    </>
  );
}

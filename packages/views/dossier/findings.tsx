"use client";

/**
 * What an audit found: each finding kept or dropped, with the studio that
 * should settle it. The kept ones become linked tasks in one act; until then
 * nothing but this report has changed.
 */

import { useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, clientErrorMessage } from "@multica/core/api";
import { bySeverity, parseDossier, parseFindings, splitObjections, writeFindings, type Finding, type Severity } from "@multica/core/dossier";
import { issueDossierOptions } from "@multica/core/dossier/queries";
import type { IssueDossierSection } from "@multica/core/dossier/schema";
import { useCreateDoc } from "@multica/core/docs";
import { FINDINGS_PER_CALL, useMakeFindingTasks } from "@multica/core/delivery/mutations";
import { issueLinksOptions } from "@multica/core/delivery/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { useSetIssueMetadata } from "@multica/core/issues/metadata";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { HandoffIssueRef, Issue } from "@multica/core/types";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { ChevronDown, FileText } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ReadonlyContent } from "../editor";
import { useT } from "../i18n";
import { AppLink } from "../navigation";
import { StepMark } from "../window/task-frame/step-mark";
import type { Studio } from "../window/studio/use-studios";
import { usePipelineStudios } from "./use-studio";
import { useSectionWriter } from "./use-section-writer";

/** Where the saved report is remembered, so that it is saved once. */
export const REPORT_KEY = "dossier_doc";

const TONE: Record<Severity | "", string> = {
  high: "text-destructive",
  medium: "text-warning",
  low: "text-muted-foreground",
  "": "text-muted-foreground",
};

/** An agent names a studio in its own words: by its name, its key or its workflow. */
export function studioNamed(studios: readonly Studio[], names: ReadonlyMap<string, string>, wanted: string): Studio | undefined {
  const name = wanted.trim().toLowerCase();
  if (!name) return undefined;
  return studios.find((s) => [s.label, s.key, names.get(s.workflowId) ?? ""].some((n) => n.toLowerCase() === name));
}

/** What an audit found in `body`, which of it became a task, and which still can. */
function useFindingTasks(issue: Issue, body: string) {
  const wsId = useWorkspaceId();
  const { studios, raw } = usePipelineStudios(issue.project_id);
  const findings = bySeverity(parseFindings(body));
  const made = useQuery({ ...issueLinksOptions(wsId, issue.id), enabled: findings.length > 0 }).data;
  const names = new Map(raw.map((s) => [s.workflow_id, s.workflow_name]));
  // The link names the task, not the finding: its title says which one it was.
  const taskOf = (f: Finding) => made?.came_out.find((l) => l.kind === "finding" && l.target.title === f.title)?.target;
  const studioOf = (f: Finding) => studioNamed(studios, names, f.studio);
  const left = findings.filter((f) => f.kept && !taskOf(f));
  return {
    studios,
    findings,
    taskOf,
    studioOf,
    left,
    homeless: left.filter((f) => !studioOf(f)),
    known: !!made,
    supported: made?.supported !== false,
  };
}

/** The findings as the report beside shows them: a tick there counts here at once. */
function useFindingsBody(issue: Issue): string {
  const wsId = useWorkspaceId();
  const written = useMemo(() => parseDossier(issue.description).sections.find((s) => s.kind === "findings"), [issue.description]);
  const { data } = useQuery({ ...issueDossierOptions(wsId, issue), enabled: !!written });
  return written ? (data?.sections.find((s) => s.key === written.key) ?? written).body : "";
}

/** How many findings of a task's audit wait to become tasks. */
export function useFindingsLeft(issue: Issue): number {
  const body = useFindingsBody(issue);
  const { left, known, supported, studios } = useFindingTasks(issue, body);
  return known && supported && studios.length > 0 ? left.length : 0;
}

/** Makes the tasks of an audit from outside its report: the header's decision while some are left. */
export function MakeFindingTasksButton({ issue }: { issue: Issue }) {
  const { t } = useT("dossier");
  const body = useFindingsBody(issue);
  const { left, homeless, studioOf } = useFindingTasks(issue, body);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button
        size="sm"
        disabled={left.length === 0 || homeless.length > 0}
        title={homeless.length > 0 ? t(($) => $.audit.homeless, { count: homeless.length }) : undefined}
        onClick={() => setAsking(true)}
      >
        {t(($) => $.audit.create, { count: left.length })}
      </Button>
      {asking && <CreateTasks issue={issue} findings={left.map((finding) => ({ finding, studio: studioOf(finding)! }))} onClose={() => setAsking(false)} />}
    </>
  );
}

export function Findings({
  issue,
  section,
  readOnly,
  actionsElsewhere = false,
}: {
  issue: Issue;
  section: IssueDossierSection;
  readOnly: boolean;
  /** The header makes the tasks. */
  actionsElsewhere?: boolean;
}) {
  const { t } = useT("dossier");
  const { body, change } = useSectionWriter(issue.id, section);
  const { studios, findings, taskOf, studioOf, left, homeless, supported } = useFindingTasks(issue, body);
  const [asking, setAsking] = useState(false);
  const patch = (id: string, with_: Partial<Finding>) =>
    void change((text) => {
      const all = parseFindings(text);
      return all.some((f) => f.id === id) ? writeFindings(text, all.map((f) => (f.id === id ? { ...f, ...with_ } : f))) : text;
    });

  if (findings.length === 0) return <ReadonlyContent content={splitObjections(section.body).rest} className="text-body" />;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ul className="flex min-w-0 flex-col gap-1.5">
        {findings.map((f) => {
          const task = taskOf(f);
          return (
            <li
              key={f.id}
              className={cn(
                "grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5 rounded-lg border px-3 py-2 @2xl/view:grid-cols-[auto_4.5rem_minmax(0,3fr)_minmax(0,2fr)_minmax(0,9rem)] @2xl/view:items-center",
                f.kept ? "border-brand/50 bg-brand/5" : "text-muted-foreground",
              )}
            >
              <Checkbox
                checked={f.kept}
                disabled={readOnly || !!task}
                aria-label={t(($) => $.audit.keep, { name: f.title })}
                onCheckedChange={(on) => patch(f.id, { kept: !!on })}
                className="mt-0.5 @2xl/view:mt-0"
              />
              <span className={cn("text-label font-medium", TONE[f.severity])}>{f.severity ? t(($) => $.severity[f.severity as Severity]) : t(($) => $.severity.none)}</span>
              <div className="col-start-2 min-w-0 @2xl/view:col-start-auto">
                <p dir="auto" className="text-body break-words">{f.title}</p>
                {f.source && <p dir="auto" className="font-mono text-micro break-all text-muted-foreground">{f.source}</p>}
              </div>
              <p dir="auto" className="col-start-2 min-w-0 text-label break-words text-muted-foreground @2xl/view:col-start-auto">{f.evidence}</p>
              <div className="col-start-2 justify-self-start @2xl/view:col-start-auto @2xl/view:justify-self-end">
                {task ? (
                  <TaskLink task={task} />
                ) : (
                  <StudioChoice
                    studios={studios}
                    chosen={studioOf(f)}
                    label={t(($) => $.audit.studio_of, { name: f.title })}
                    disabled={readOnly || !f.kept}
                    onChoose={(studio) => patch(f.id, { studio: studio.label })}
                  />
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!readOnly && studios.length > 0 && supported && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 pt-1">
          {!actionsElsewhere && (
            <Button size="sm" disabled={left.length === 0 || homeless.length > 0} onClick={() => setAsking(true)}>
              {t(($) => $.audit.create, { count: left.length })}
            </Button>
          )}
          <p className="text-caption text-muted-foreground">
            {homeless.length > 0 ? t(($) => $.audit.homeless, { count: homeless.length }) : left.length === 0 ? t(($) => $.audit.none_left) : t(($) => $.audit.nothing_changed)}
          </p>
          <Report issue={issue} />
        </div>
      )}
      {!readOnly && (studios.length === 0 || !supported) && (
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <p className="text-caption text-muted-foreground">{t(($) => (supported ? $.audit.no_pipeline : $.pass.unsupported))}</p>
          <Report issue={issue} />
        </div>
      )}
      {asking && (
        <CreateTasks
          issue={issue}
          findings={left.map((finding) => ({ finding, studio: studioOf(finding)! }))}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  );
}

export function TaskLink({ task, onFollow }: { task: HandoffIssueRef; onFollow?: () => void }) {
  const paths = useWorkspacePaths();
  return (
    <AppLink href={paths.issueDetail(issueRouteRef(task))} title={task.title} onClick={onFollow} className="text-label font-medium text-brand hover:underline">
      {task.identifier}
    </AppLink>
  );
}

function StudioChoice({
  studios,
  chosen,
  label,
  disabled,
  onChoose,
}: {
  studios: readonly Studio[];
  chosen: Studio | undefined;
  label: string;
  disabled: boolean;
  onChoose: (studio: Studio) => void;
}) {
  const { t } = useT("dossier");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled || studios.length === 0}
        render={
          <Button
            variant="outline"
            size="xs"
            aria-label={`${label} ${chosen?.label ?? t(($) => $.audit.studio_choose)}`}
            style={{ "--studio": chosen?.color ?? "var(--foreground)" } as CSSProperties}
            className={cn("max-w-44", chosen ? "text-(--studio)" : "text-warning")}
          />
        }
      >
        {chosen && <StepMark statusKey={chosen.key} category={chosen.category} icon={chosen.icon} className="size-3.5 shrink-0" />}
        <span className="truncate">{chosen?.label ?? t(($) => $.audit.studio_choose)}</span>
        <ChevronDown aria-hidden className="size-3 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
        <DropdownMenuRadioGroup value={chosen?.key ?? ""} onValueChange={(key) => onChoose(studios.find((s) => s.key === key)!)}>
          {studios.map((s) => (
            <DropdownMenuRadioItem key={s.key} value={s.key}>{s.label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Keeps the report in Documents once; afterwards, the way to it. */
function useKeepReport(issue: Issue) {
  const { t } = useT("dossier");
  const create = useCreateDoc();
  const remember = useSetIssueMetadata(issue.id);
  const qc = useQueryClient();
  const wsId = useWorkspaceId();
  const saving = useRef(false);
  const docId = typeof issue.metadata?.[REPORT_KEY] === "string" ? (issue.metadata[REPORT_KEY] as string) : null;
  const keep = async (): Promise<boolean> => {
    if (docId || saving.current) return true;
    saving.current = true;
    try {
      // As it is now, with what was just kept or dropped.
      const now = await qc.fetchQuery({ ...issueDetailOptions(wsId, issue.id), staleTime: 0 });
      if (now.metadata?.[REPORT_KEY]) return true;
      const { preamble, sections } = parseDossier(now.description);
      const doc = await create.mutateAsync({
        title: now.title,
        content: [`${now.identifier}`, preamble, ...sections.flatMap((s) => [`## ${s.title}`, s.body])].filter((p) => p.trim()).join("\n\n"),
        visibility: "workspace",
      });
      try {
        await remember.mutateAsync({ key: REPORT_KEY, value: doc.id });
      } catch (error) {
        // Not remembered, it would be saved again next time.
        await api.deleteDoc(doc.id).catch(() => undefined);
        throw error;
      }
      return true;
    } catch (error) {
      toast.error(t(($) => $.audit.report_failed), { description: clientErrorMessage(error) });
      return false;
    } finally {
      saving.current = false;
    }
  };
  return { docId, keep, pending: create.isPending || remember.isPending };
}

function Report({ issue }: { issue: Issue }) {
  const { t } = useT("dossier");
  const paths = useWorkspacePaths();
  const { docId, keep, pending } = useKeepReport(issue);
  return docId ? (
    <AppLink href={paths.docDetail(docId)} className="ml-auto flex items-center gap-1.5 text-label text-brand hover:underline">
      <FileText aria-hidden className="size-3.5" />
      {t(($) => $.audit.report)}
    </AppLink>
  ) : (
    <Button size="sm" variant="ghost" className="ml-auto" disabled={pending} onClick={() => void keep()}>
      <FileText aria-hidden />
      {t(($) => $.audit.report_keep)}
    </Button>
  );
}

function CreateTasks({ issue, findings, onClose }: { issue: Issue; findings: { finding: Finding; studio: Studio }[]; onClose: () => void }) {
  const { t } = useT("dossier");
  const create = useMakeFindingTasks(issue.id);
  const { keep } = useKeepReport(issue);
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  // What was asked for stays listed while its rows turn into links behind.
  const [list] = useState(findings);
  const counts = new Map<string, { studio: Studio; count: number }>();
  for (const { studio } of list) counts.set(studio.key, { studio, count: (counts.get(studio.key)?.count ?? 0) + 1 });
  const go = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    try {
      const input = list.map(({ finding: f, studio }) => ({
        key: f.id,
        workflow_id: studio.workflowId,
        title: f.title,
        description: [f.evidence, f.source && `**${t(($) => $.audit.source)}** ${f.source}`].filter(Boolean).join("\n\n"),
        ...(f.severity ? { priority: f.severity } : {}),
      }));
      // All or none by call: a stop between two leaves the rest to try again, and none is made twice.
      for (let at = 0; at < input.length; at += FINDINGS_PER_CALL) await create.mutateAsync(input.slice(at, at + FINDINGS_PER_CALL));
      toast.success(t(($) => $.audit.created, { count: input.length }));
      await keep();
      onClose();
    } catch (error) {
      toast.error(t(($) => $.audit.create_failed), { description: clientErrorMessage(error) });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(($) => $.audit.ask, { count: list.length })}</DialogTitle>
          <DialogDescription>{t(($) => $.audit.ask_hint)}</DialogDescription>
        </DialogHeader>
        <dl className="flex flex-col divide-y rounded-lg border">
          {[...counts.values()].map(({ studio, count }) => (
            <div key={studio.key} className="flex items-center gap-3 px-3 py-2 text-label">
              <dt className="min-w-0 flex-1 truncate">{studio.label}</dt>
              <dd className="tabular-nums">{t(($) => $.pass.tasks, { count })}</dd>
            </div>
          ))}
        </dl>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{t(($) => $.pass.keep_talking)}</Button>
          <Button autoFocus disabled={busy} onClick={() => void go()}>
            {busy && <Spinner className="size-3.5" />}
            {t(($) => $.audit.create, { count: list.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

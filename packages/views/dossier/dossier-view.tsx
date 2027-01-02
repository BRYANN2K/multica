"use client";

/**
 * A task's dossier: a document in sections that the agent and the people fill
 * together while they talk. Picking a part carries it into the next message.
 */

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { parseDossier } from "@multica/core/dossier";
import { issueDossierOptions, useSetDossierStart } from "@multica/core/dossier/queries";
import type { IssueDossierSection } from "@multica/core/dossier/schema";
import { useDossierFocus } from "@multica/core/dossier/focus-store";
import { useDossierSectionStore } from "@multica/core/dossier/section-store";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueAttachmentsOptions } from "@multica/core/issues/queries";
import type { StartingPoint } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { ArrowRight, ChevronDown, FileText, ScanLine } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ReadonlyContent } from "../editor";
import { StartingGlyph } from "../factory/starting-glyph";
import { useT } from "../i18n";
import { useTaskWorkflow } from "../issues/components/task-flow";
import { ViewBox, ViewEmpty, ViewFailed, ViewLoading } from "../window/task-view/shell";
import type { TaskViewProps } from "../window/task-view/types";
import { AreaTiles } from "./area-tiles";
import { Findings } from "./findings";
import { PassOn } from "./pass-on";
import { SectionCard } from "./section-card";
import { startingPoint } from "./use-studio";

/** Kinds short enough to stand side by side. */
const HALF: readonly IssueDossierSection["kind"][] = ["sources", "code", "list", "unchecked"];

/** Two short sections in a row share a line; one alone takes it whole. */
export function halves(sections: readonly IssueDossierSection[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (let i = 0; i + 1 < sections.length; i++) {
    const [a, b] = [sections[i]!, sections[i + 1]!];
    if (!HALF.includes(a.kind) || !HALF.includes(b.kind)) continue;
    out.add(a.key).add(b.key);
    i++;
  }
  return out;
}

export function DossierView({ issue, readOnly, guest, actionsElsewhere, besideChat, onOpenSheet }: TaskViewProps) {
  const { t } = useT("dossier");
  const wsId = useWorkspaceId();
  const me = useAuthStore((s) => s.user?.id);
  const query = useQuery(issueDossierOptions(wsId, issue));
  const { data: attachments } = useQuery(issueAttachmentsOptions(issue.id));
  const workflow = useTaskWorkflow(issue);
  const picked = useDossierFocus((s) => s.picked[issue.id]) ?? null;
  const pick = useDossierFocus((s) => s.pick);

  // What changed is counted from the last time the reader left this dossier, and stays marked while they are here.
  const [since] = useState(() => useDossierSectionStore.getState().seen[issue.id] ?? new Date().toISOString());
  useEffect(() => () => useDossierSectionStore.getState().leave(issue.id, new Date().toISOString()), [issue.id]);

  const supported = query.data?.supported === true;
  // A server without single sections still has the whole text.
  const local = useMemo(() => {
    const read = parseDossier(issue.description);
    return {
      preamble: read.preamble,
      areas: [] as string[],
      start_key: null,
      sections: read.sections.map(
        (s): IssueDossierSection => ({ ...s, version: "", updated_at: null, updated_by_type: null, updated_by_id: null }),
      ),
    };
  }, [issue.description]);
  if (query.isPending) return <ViewLoading />;
  if (query.isError && !query.data) return <ViewFailed onRetry={() => void query.refetch()} />;
  const dossier = supported ? query.data! : local;
  const point = startingPoint(workflow, dossier.start_key);
  const points = workflow?.starting_points ?? [];
  const canWrite = supported && !readOnly;

  if (dossier.sections.length === 0 && !(canWrite && points.length > 0)) {
    return (
      <ViewEmpty
        icon={FileText}
        title={t(($) => $.view.none)}
        hint={t(($) => $.view.none_hint)}
        action={<Button variant="outline" size="xs" onClick={onOpenSheet}>{t(($) => $.view.open_sheet)}</Button>}
      />
    );
  }

  const half = halves(dossier.sections);
  const areas = point?.audit?.areas ?? [];
  // The areas stand for the section that says what is looked at, until somebody writes in it.
  const before = dossier.sections[dossier.sections.findIndex((s) => s.kind === "findings") - 1];
  const scope = areas.length > 0 && before?.kind === "list" && !before.body.trim() ? before : undefined;
  return (
    <div className="@container/view min-h-0 flex-1 overflow-y-auto">
      <div className="flex w-full flex-col gap-4 px-5.5 pt-4.5 pb-10">
        <header className="flex min-w-0 flex-col items-start">
          {(point || (canWrite && points.length > 0)) && (
            <StartBadge issueId={issue.id} points={points} point={point} disabled={!canWrite} />
          )}
          <h2 dir="auto" className="max-w-full text-title font-semibold text-balance break-words">{issue.title}</h2>
          <p className="mt-0.5 text-label text-muted-foreground">
            {t(($) => (guest ? $.view.lead_guest : readOnly ? $.view.lead_past : $.view.lead))}
          </p>
        </header>
        {dossier.preamble && <FirstWords text={dossier.preamble} attachments={attachments} brief={besideChat} />}
        {areas.length > 0 && <Areas issueId={issue.id} title={scope?.title} point={point!} kept={dossier.areas} disabled={!canWrite} />}
        {dossier.sections.length === 0 && <p className="text-label text-muted-foreground">{t(($) => $.view.pick_start)}</p>}
        <div className="grid min-w-0 items-start gap-4 @2xl/view:grid-cols-2">
          {dossier.sections.filter((s) => s !== scope).map((section) => (
            <SectionCard
              key={section.key}
              issueId={issue.id}
              section={section}
              help={point?.sections?.find((s) => s.key === section.key)?.help}
              picked={picked === section.key}
              onPick={() => pick(issue.id, picked === section.key ? null : section.key)}
              fresh={!!section.updated_at && Date.parse(section.updated_at) > Date.parse(since) && !(section.updated_by_type === "member" && section.updated_by_id === me)}
              readOnly={readOnly}
              live={supported}
              attachments={attachments}
              className={cn(!half.has(section.key) && "@2xl/view:col-span-2")}
            >
              {section.kind === "findings" && supported ? <Findings issue={issue} section={section} readOnly={!canWrite} actionsElsewhere={actionsElsewhere} /> : undefined}
            </SectionCard>
          ))}
        </div>
        {!readOnly && !actionsElsewhere && dossier.sections.length > 0 && !point?.audit && (
          <ViewBox icon={ArrowRight} title={t(($) => $.pass.title)}>
            <PassOn issue={issue} />
          </ViewBox>
        )}
      </div>
    </div>
  );
}

/** The request the dossier began with, folded when long. */
function FirstWords({ text, attachments, brief = false }: { text: string; /** One line: the chat beside it shows the rest. */ brief?: boolean; attachments?: React.ComponentProps<typeof ReadonlyContent>["attachments"] }) {
  const { t } = useT("dossier");
  const long = text.length > (brief ? 80 : 280) || text.split("\n").length > (brief ? 1 : 4);
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={t(($) => $.view.request)} className="min-w-0 border-l-2 pl-3">
      <div className={cn("text-body", long && !open && (brief ? "line-clamp-1" : "max-h-20 overflow-hidden mask-b-from-60%"))}>
        <ReadonlyContent content={text} attachments={attachments} className="break-words" />
      </div>
      {long && (
        <Button variant="link" size="xs" className="h-auto px-0" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(($) => (open ? $.view.less : $.view.more))}
        </Button>
      )}
    </section>
  );
}

function useStart(issueId: string) {
  const { t } = useT("dossier");
  const set = useSetDossierStart(issueId);
  return {
    pending: set.isPending,
    apply: (key: string, areas?: string[]) =>
      void set
        .mutateAsync({ key, ...(areas ? { areas } : {}) })
        .catch((error: unknown) => toast.error(t(($) => $.view.start_failed), { description: clientErrorMessage(error) })),
  };
}

/** What the task began as, and the menu that changes it: sections are added, nothing written is removed. */
function StartBadge({ issueId, points, point, disabled }: { issueId: string; points: readonly StartingPoint[]; point: StartingPoint | undefined; disabled: boolean }) {
  const { t } = useT("dossier");
  const start = useStart(issueId);
  const shown = (
    <>
      {point && <StartingGlyph point={{ icon: point.icon }} className="size-3.5" />}
      <span dir="auto" className="truncate">{point?.name ?? t(($) => $.view.start_choose)}</span>
    </>
  );
  const look = "mb-2 flex h-6 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-brand/12 px-2 text-caption font-medium text-brand";
  if (disabled) return <span className={look}>{shown}</span>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={start.pending}
        render={<button type="button" aria-label={t(($) => $.view.start_change, { name: point?.name ?? "" })} className={cn(look, "hover:bg-brand/20")} />}
      >
        {shown}
        <ChevronDown aria-hidden className="size-3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 max-w-80 overflow-y-auto">
        <DropdownMenuRadioGroup value={point?.key ?? ""} onValueChange={(key) => key !== point?.key && start.apply(String(key))}>
          {points.map((p) => (
            <DropdownMenuRadioItem key={p.key} value={p.key}>
              <StartingGlyph point={p} />
              <span className="flex min-w-0 flex-col">
                <span dir="auto" className="truncate">{p.name}</span>
                {p.help && <span dir="auto" className="line-clamp-2 text-caption text-muted-foreground">{p.help}</span>}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Areas({ issueId, title, point, kept, disabled }: { issueId: string; title?: string; point: StartingPoint; kept: readonly string[]; disabled: boolean }) {
  const { t } = useT("dossier");
  const start = useStart(issueId);
  const areas = point.audit?.areas ?? [];
  const on = areas.filter((a) => kept.length === 0 || kept.includes(a.key)).map((a) => a.key);
  return (
    <ViewBox icon={ScanLine} title={title ?? t(($) => $.audit.areas)} aside={t(($) => $.audit.areas_of, { kept: on.length, count: areas.length })}>
      <AreaTiles
        areas={areas}
        kept={on}
        disabled={start.pending}
        onToggle={
          disabled
            ? undefined
            : (key, add) => {
                const next = areas.map((a) => a.key).filter((k) => (k === key ? add : on.includes(k)));
                // Looking at nothing is not an audit: the last one stays.
                if (next.length > 0) start.apply(point.key, next);
              }
        }
      />
    </ViewBox>
  );
}

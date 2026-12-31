"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronDown, CircleDashed, XCircle } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import type { Verdict } from "@multica/core/issues/criteria";
import { cardCriteria, countHeld, isOlderCommit, type CardCriteria, type CriterionState, type Proof } from "@multica/core/issues/proofs";
import { snapshotOf, specChange, useSpecSnapshotStore } from "@multica/core/issues/spec-snapshot-store";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { Attachment, Issue, TimelineEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { fileIcon } from "../../../editor/utils/file-icon";
import { getPreviewKind } from "../../../editor/utils/preview";
import { useT } from "../../../i18n";
import { useIssueCode } from "../../../platform";
import { useFirstRows } from "../../../projects/components/plan/show-more";
import { DeliverableThumbnail } from "../deliverables/deliverable-thumbnail";
import { useOpenAttachment } from "../deliverables/use-open-attachment";
import { CopyLine } from "./copy-line";
import { verdictsOptions, withServerVerdicts, type ServerVerdict } from "./server-verdicts";

/** Files shown on a closed line; the others are inside. */
const FILES_ON_LINE = 2;

/** A criterion somebody still has to look at. */
const isOpen = (row: CriterionState, older: boolean, changed: boolean) => row.verdict?.value !== "held" || older || changed;

export function useCardCriteria(
  task: { id?: Issue["id"]; workspace_id?: Issue["workspace_id"]; description: Issue["description"] },
  timeline: readonly TimelineEntry[],
): CardCriteria {
  const { verdictTable, proofTable } = usePlanStore((s) => s.settings);
  const { id, description, workspace_id: wsId = "" } = task;
  // A card that names no workspace asks the server for nothing.
  const { data: server } = useQuery(verdictsOptions(wsId, wsId ? (id ?? "") : ""));
  return useMemo(
    () => withServerVerdicts(cardCriteria(description ?? "", timeline, verdictTable, proofTable), server?.verdicts ?? []),
    [description, timeline, verdictTable, proofTable, server],
  );
}

/**
 * What the owner approved, line by line, with the proof the builder gave and
 * what another agent said of it. Nothing shows until one of the two exists:
 * before that, the description already says it all.
 */
export function CriteriaSection({ issue, timeline, onComment, tabbed = false }: {
  issue: Issue;
  timeline: readonly TimelineEntry[];
  onComment: (commentId: string) => void;
  /**
   * Where the criteria have a tab of their own: shown before any proof, said
   * when there are none, and without the heading and the fold the tab replaces.
   */
  tabbed?: boolean;
}) {
  const { t } = useT("plan");
  const { t: tTasks } = useT("tasks");
  const { rows, unread, provedAt } = useCardCriteria(issue, timeline);

  const kept = useSpecSnapshotStore((s) => s.byIssue[issue.id]);
  const change = specChange(provedAt, rows, timeline, kept);
  const seen = provedAt !== null && change.state === "same" && kept?.at !== provedAt;
  useEffect(() => {
    if (seen) useSpecSnapshotStore.getState().keep(issue.id, snapshotOf(provedAt!, rows));
  }, [seen, issue.id, provedAt, rows]);

  const empty = unread.length === 0 && !(tabbed ? rows.length > 0 : rows.some((r) => r.proof || r.verdict));
  if (empty) return tabbed ? <p className="mt-4 text-body text-muted-foreground">{tTasks(($) => $.task.no_criteria)}</p> : null;
  return <Section issueId={issue.id} rows={rows} unread={unread} change={change} onComment={onComment} title={t(($) => $.proof.title)} tabbed={tabbed} />;
}

function Section({ issueId, rows, unread, change, onComment, title, tabbed }: {
  issueId: string;
  rows: CriterionState[];
  unread: { commentId: string; what: "proof" | "verdict" }[];
  change: ReturnType<typeof specChange>;
  onComment: (commentId: string) => void;
  title: string;
  tabbed: boolean;
}) {
  const { t } = useT("plan");
  const [closedByHand, setClosed] = useState<boolean | null>(null);
  const [onlyOpenByHand, setOnlyOpen] = useState<boolean | null>(null);
  const firstRows = usePlanStore((s) => s.settings.firstRows);
  const code = useIssueCode().useProofCode(issueId);
  const { data: pulls } = useQuery(issuePullRequestsOptions(issueId));
  const heads = code?.heads.length ? code.heads : (pulls?.pull_requests ?? []).flatMap((pr) => pr.diff_head_sha ?? []);
  const { open: openFile, modal } = useOpenAttachment();

  const lines = rows.map((row) => {
    const older = row.proof !== null && isOlderCommit(row.proof, heads) === true;
    const changed = change.state === "changed" && change.ids.has(row.id);
    return { row, older, changed, open: isOpen(row, older, changed) };
  });
  const left = lines.filter((l) => l.open).length;
  const unproved = rows.filter((r) => !r.proof).length;
  const checked = rows.some((r) => r.verdict);
  const unreadable = (what: "proof" | "verdict") => unread.some((u) => u.what === what);
  // Nothing left to look at folds away, and a long list starts with what is.
  const closed = !tabbed && (closedByHand ?? (left === 0 && unread.length === 0));
  const filtered = left > 0 && (onlyOpenByHand ?? rows.length > firstRows);
  const { shown, button: more } = useFirstRows(filtered ? lines.filter((l) => l.open) : lines);

  return (
    <section aria-label={title} data-testid="criteria" className={cn("@container", tabbed ? "mt-2" : "mt-10")}>
      <div className="mb-2 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
        {!tabbed && (
          <button
            type="button"
            aria-expanded={!closed}
            onClick={() => setClosed(!closed)}
            className="flex items-center gap-1.5 rounded-md text-body font-medium outline-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronDown aria-hidden className={cn("size-3.5 text-muted-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none", closed && "-rotate-90")} />
            {title}
          </button>
        )}
        <span className="text-caption tabular-nums text-muted-foreground">
          {[
            checked && !unreadable("verdict") && t(($) => $.proof.held_of, { met: countHeld(rows), total: rows.length }),
            unproved > 0 && !unreadable("proof") && t(($) => $.proof.without, { count: unproved }),
          ]
            .filter(Boolean)
            .join(", ")}
        </span>
        <span className="ml-auto flex items-center gap-2">
          {!closed && left > 0 && left < rows.length ? (
            <Button variant="ghost" size="xs" aria-pressed={filtered} onClick={() => setOnlyOpen(!filtered)}>
              {filtered ? t(($) => $.proof.show_all, { count: rows.length }) : t(($) => $.proof.show_open, { count: left })}
            </Button>
          ) : null}
          {code?.app}
        </span>
      </div>
      {closed ? null : (
        <>
          {unread.map(({ commentId, what }) => (
            <Notice key={what} action={<LinkButton onClick={() => onComment(commentId)}>{t(($) => $.proof.see_comment)}</LinkButton>}>
              {what === "proof" ? t(($) => $.proof.unread_proof) : t(($) => $.proof.unread_verdict)}
            </Notice>
          ))}
          {change.state === "unknown" ? <Notice>{t(($) => $.proof.spec_moved)}</Notice> : null}
          {rows.length > 0 ? (
            <div className="overflow-hidden rounded-card border bg-card shadow-surface">
              <ul className="divide-y">
                {shown.map(({ row, older, changed }) => (
                  <CriterionLine key={row.id} row={row} older={older} changed={changed} unread={unreadable} onFile={openFile} onComment={onComment} />
                ))}
              </ul>
              {more}
            </div>
          ) : null}
        </>
      )}
      {modal}
    </section>
  );
}

function Notice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <p role="status" className="mb-2 flex flex-wrap items-center gap-2 text-body text-muted-foreground">
      <AlertTriangle aria-hidden className="size-3.5 shrink-0 text-warning" />
      {children}
      {action}
    </p>
  );
}

function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="rounded-xs text-foreground underline underline-offset-2 outline-none hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </button>
  );
}

const VERDICTS = {
  held: { Icon: CheckCircle2, tone: "text-success" },
  not_held: { Icon: XCircle, tone: "text-destructive" },
  not_proven: { Icon: AlertTriangle, tone: "text-warning" },
} satisfies Record<Verdict, unknown>;

function useVerdictName() {
  const { t } = useT("plan");
  return (verdict: Verdict) =>
    verdict === "held" ? t(($) => $.settings.held) : verdict === "not_held" ? t(($) => $.settings.notHeld) : t(($) => $.settings.notProven);
}

function CriterionLine({ row, older, changed, unread, onFile, onComment }: {
  row: CriterionState;
  older: boolean;
  changed: boolean;
  /** Tables nobody could read: what they say of this one is not known. */
  unread: (what: "proof" | "verdict") => boolean;
  onFile: (file: Attachment) => void;
  onComment: (commentId: string) => void;
}) {
  const { t } = useT("plan");
  const { getAgentName, getActorName } = useActorName();
  const verdictName = useVerdictName();
  const [open, setOpen] = useState(false);
  const { proof } = row;
  const verdict: ServerVerdict | null = row.verdict;
  const verdictBy = !verdict ? "" : verdict.byType === "member" ? getActorName("member", verdict.by) : getAgentName(verdict.by);
  const files = proof?.files ?? [];
  const mark = verdict && VERDICTS[verdict.value];
  const notes = [changed && t(($) => $.proof.changed), older && t(($) => $.proof.older), !proof && !unread("proof") && t(($) => $.proof.none)].filter(Boolean);
  // Held without a proof: somebody checked it all the same.
  const quiet = !changed && !older && verdict?.value === "held";

  return (
    <li data-criterion={row.id} className="relative">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 px-3 py-2 @lg:grid-cols-[minmax(0,1fr)_auto_8rem]">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="min-w-0 rounded-xs text-left outline-none after:absolute after:inset-x-0 after:top-0 after:h-10 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className={cn("text-body", !open && "line-clamp-2", open && "whitespace-pre-line")}>
            <span className="mr-2 text-caption tabular-nums text-muted-foreground">{row.id}</span>
            {row.text}
          </span>
          {notes.length > 0 ? <span className={cn("mt-0.5 block text-caption", quiet ? "text-muted-foreground" : "text-warning")}>{notes.join(", ")}</span> : null}
        </button>
        {files.length > 0 && !open ? (
          <span className="relative z-1 flex items-center gap-1">
            {files.slice(0, FILES_ON_LINE).map((file) => (
              <FileButton key={file.id} file={file} onOpen={onFile} className="h-8 w-12" />
            ))}
            {files.length > FILES_ON_LINE ? <span className="text-caption tabular-nums text-muted-foreground">+{files.length - FILES_ON_LINE}</span> : null}
          </span>
        ) : (
          <span />
        )}
        <span className="col-span-2 flex min-w-0 items-center gap-1.5 text-caption @lg:col-span-1 @lg:min-h-6">
          {verdict && mark ? (
            <>
              <mark.Icon aria-hidden className={cn("size-3.5 shrink-0", mark.tone)} />
              <span className="min-w-0 truncate">
                {verdictName(verdict.value)} <span className="text-muted-foreground">{verdictBy}</span>
              </span>
            </>
          ) : unread("verdict") ? null : (
            <>
              <CircleDashed aria-hidden className="size-3.5 shrink-0 text-faint-foreground" />
              <span className="truncate text-muted-foreground">{t(($) => $.proof.unchecked)}</span>
            </>
          )}
        </span>
      </div>
      {open ? (
        <div className="flex flex-col gap-2 px-3 pb-3 text-body">
          {verdict?.note ? <p className="whitespace-pre-line text-muted-foreground">{verdict.note}</p> : null}
          {proof ? <ProofDetail proof={proof} older={older} onFile={onFile} /> : null}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground">
            {proof ? <LinkButton onClick={() => onComment(proof.commentId)}>{t(($) => $.proof.see_proof, { name: getAgentName(proof.by) })}</LinkButton> : null}
            {verdict?.commentId ? <LinkButton onClick={() => onComment(verdict.commentId)}>{t(($) => $.proof.see_verdict, { name: verdictBy })}</LinkButton> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** Pictures and videos, then what only has a name to show. */
function byKind(files: readonly Attachment[]): [Attachment[], Attachment[]] {
  const seen = (file: Attachment) => ["image", "video"].includes(getPreviewKind(file.content_type, file.filename) ?? "");
  return [files.filter(seen), files.filter((f) => !seen(f))];
}

/** The pictures and videos of each criterion, large enough to judge without opening one. */
export function ProofPictures({ rows }: { rows: readonly CriterionState[] }) {
  const { open, modal } = useOpenAttachment();
  const shownOnce = new Set<string>();
  const lines = rows.flatMap((row) => {
    // One picture may prove several criteria: it is shown with the first.
    const pictures = byKind(row.proof?.files ?? [])[0].filter(({ id }) => !shownOnce.has(id));
    for (const { id } of pictures) shownOnce.add(id);
    return pictures.length > 0 ? [{ row, pictures }] : [];
  });
  const { shown, button } = useFirstRows(lines);
  if (lines.length === 0) return null;
  return (
    <div className="@container overflow-hidden rounded-card border bg-card shadow-surface">
      <ul className="divide-y">
        {shown.map(({ row, pictures }) => (
          <li key={row.id} className="flex flex-col gap-2 p-3">
            <p className="text-body text-pretty">
              <span className="mr-2 text-caption tabular-nums text-muted-foreground">{row.id}</span>
              {row.text}
            </p>
            <Pictures files={pictures} onFile={open} />
          </li>
        ))}
      </ul>
      {button}
      {modal}
    </div>
  );
}

/** Two pictures of the same place sit side by side. */
function Pictures({ files, onFile }: { files: readonly Attachment[]; onFile: (file: Attachment) => void }) {
  return (
    <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
      {files.map((file) => (
        <figure key={file.id} className="min-w-0">
          <FileButton file={file} onOpen={onFile} className="aspect-video w-full" />
          <figcaption className="mt-1 truncate text-caption text-muted-foreground">{file.filename}</figcaption>
        </figure>
      ))}
    </div>
  );
}

function ProofDetail({ proof, older, onFile }: { proof: Proof; older: boolean; onFile: (file: Attachment) => void }) {
  const { t } = useT("plan");
  const [pictures, others] = byKind(proof.files);
  return (
    <>
      {proof.text ? <p className="whitespace-pre-line text-muted-foreground">{proof.text}</p> : null}
      {pictures.length > 0 ? <Pictures files={pictures} onFile={onFile} /> : null}
      {others.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {others.map((file) => {
            const Icon = fileIcon(file.content_type, file.filename);
            return (
              <Button key={file.id} variant="outline" size="xs" className="max-w-full" onClick={() => onFile(file)}>
                <Icon aria-hidden className="size-3.5" />
                <span className="truncate">{file.filename}</span>
              </Button>
            );
          })}
        </div>
      ) : null}
      {proof.redo ? (
        <div className="flex min-w-0 items-center gap-2 text-caption">
          <span className="shrink-0 text-muted-foreground">{t(($) => $.settings.redo)}</span>
          {proof.redoIsCommand ? (
            <>
              <code className="min-w-0 truncate rounded-sm bg-muted px-1.5 py-0.5" title={proof.redo}>
                {proof.redo}
              </code>
              <CopyLine text={proof.redo} />
            </>
          ) : (
            <span className="min-w-0">{proof.redo}</span>
          )}
        </div>
      ) : null}
      {proof.commit ? (
        <p className={cn("text-caption", older ? "text-warning" : "text-muted-foreground")}>
          {older ? t(($) => $.proof.older_hint, { sha: proof.commit.slice(0, 8) }) : t(($) => $.proof.commit_line, { sha: proof.commit.slice(0, 8) })}
        </p>
      ) : null}
    </>
  );
}

function FileButton({ file, onOpen, className }: { file: Attachment; onOpen: (file: Attachment) => void; className: string }) {
  return (
    <button
      type="button"
      aria-label={file.filename}
      title={file.filename}
      onClick={() => onOpen(file)}
      className={cn("block overflow-hidden rounded-md ring-1 ring-border outline-none transition-shadow hover:ring-foreground/25 focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      <DeliverableThumbnail attachment={file} showTypeLabel={false} className="size-full" />
    </button>
  );
}

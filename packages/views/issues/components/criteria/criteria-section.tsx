"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ChevronDown, Circle, CircleDashed, ListChecks, XCircle } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import { issueVerdictsOptions } from "@multica/core/factory/queries";
import type { Verdict } from "@multica/core/issues/criteria";
import { rowOf } from "@multica/core/issues/criteria-stand";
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
import { useStillAtWork } from "./cases";
import { withServerVerdicts, type ServerVerdict } from "./server-verdicts";
import { VerdictActions } from "./verdict-actions";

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
  const { data: server } = useQuery(issueVerdictsOptions(wsId, wsId ? (id ?? "") : ""));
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
export function CriteriaSection({ issue, timeline, onComment, plain = false, table = false, readOnly = false }: {
  issue: Issue;
  timeline: readonly TimelineEntry[];
  onComment: (commentId: string) => void;
  /**
   * As a part of the task page: shown before any proof, in plain lines, and
   * without the fold.
   */
  plain?: boolean;
  /**
   * As a view: every criterion in columns with its proof and verdict, whether
   * proven or not. `bare` is the same without box or column names, for a part
   * of a longer page.
   */
  table?: boolean | "bare";
  /** Looked at only: no verdict buttons. */
  readOnly?: boolean;
}) {
  const { t } = useT("plan");
  const { rows, unread, provedAt } = useCardCriteria(issue, timeline);
  const wsId = issue.workspace_id ?? "";
  const { data: server } = useQuery(issueVerdictsOptions(wsId, wsId ? issue.id : ""));

  const kept = useSpecSnapshotStore((s) => s.byIssue[issue.id]);
  const change = specChange(provedAt, rows, timeline, kept);
  const seen = provedAt !== null && change.state === "same" && kept?.at !== provedAt;
  useEffect(() => {
    if (seen) useSpecSnapshotStore.getState().keep(issue.id, snapshotOf(provedAt!, rows));
  }, [seen, issue.id, provedAt, rows]);

  const running = (server?.verdicts ?? []).filter((v) => v.result === "running");
  const atWork = useStillAtWork(issue, !readOnly && running.length > 0);
  const playing = new Set(running.filter(atWork).flatMap((v) => rows[rowOf(rows, v.criterion)]?.id ?? []));

  const empty = unread.length === 0 && !(plain || table ? rows.length > 0 : rows.some((r) => r.proof || r.verdict));
  if (empty) return null;
  return (
    <Section
      issueId={issue.id}
      rows={rows}
      unread={unread}
      change={change}
      onComment={onComment}
      title={t(($) => $.proof.title)}
      plain={plain}
      table={table}
      writable={!!server?.supported && !readOnly}
      playing={playing}
    />
  );
}

function Section({ issueId, rows, unread, change, onComment, title, plain, table: asTable, writable, playing }: {
  issueId: string;
  rows: CriterionState[];
  unread: { commentId: string; what: "proof" | "verdict" }[];
  change: ReturnType<typeof specChange>;
  onComment: (commentId: string) => void;
  title: string;
  plain: boolean;
  table: boolean | "bare";
  writable: boolean;
  /** The criteria an agent is checking now. */
  playing: ReadonlySet<string>;
}) {
  const { t } = useT("plan");
  const table = asTable !== false;
  const boxed = asTable === true;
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
  const closed = !plain && !table && (closedByHand ?? (left === 0 && unread.length === 0));
  const filtered = !table && left > 0 && (onlyOpenByHand ?? rows.length > firstRows);
  const { shown, button: more } = useFirstRows(filtered ? lines.filter((l) => l.open) : lines);

  return (
    <section aria-label={title} data-testid="criteria" className={cn("@container", boxed ? "rounded-card border bg-card p-3 shadow-surface" : table ? "" : plain ? "mt-6" : "mt-10")}>
      <div className="mb-2 flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
        {boxed ? (
          <h3 className="flex items-center gap-2 text-label font-semibold">
            <ListChecks aria-hidden className="size-3.5 text-brand" />
            {t(($) => $.proof.count, { count: rows.length })}
          </h3>
        ) : table ? (
          <h3 className="text-label font-semibold">{title}</h3>
        ) : plain ? (
          <h2 className="text-title-sm font-semibold">{title}</h2>
        ) : (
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
        <span className={cn("text-caption tabular-nums text-muted-foreground", boxed && "ml-auto")}>
          {[
            playing.size > 0 && t(($) => $.proof.held_playing, { met: countHeld(rows), count: playing.size }),
            playing.size === 0 && checked && !unreadable("verdict") && t(($) => $.proof.held_of, { met: countHeld(rows), total: rows.length }),
            playing.size === 0 && unproved > 0 && !unreadable("proof") && t(($) => $.proof.without, { count: unproved }),
          ]
            .filter(Boolean)
            .join(", ")}
        </span>
        <span className={cn("ml-auto flex items-center gap-2", table && "hidden")}>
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
            <div className={cn(!plain && !table && "overflow-hidden rounded-card border bg-card shadow-surface")}>
              {boxed ? (
                <div aria-hidden className={cn(TABLE_COLUMNS, "hidden pb-1.5 text-caption font-medium text-muted-foreground @lg:grid")}>
                  <span />
                  <span>{t(($) => $.proof.col_criterion)}</span>
                  <span>{t(($) => $.proof.col_proof)}</span>
                  <span className="text-right">{t(($) => $.proof.col_verdict)}</span>
                </div>
              ) : null}
              <ul className={plain ? "flex flex-col gap-0.5" : table ? "border-t [&>li+li]:border-t" : "divide-y"}>
                {shown.map(({ row, older, changed }) => (
                  <CriterionLine
                    key={row.id}
                    row={row}
                    plain={plain}
                    table={table}
                    actions={
                      writable ? (
                        <VerdictActions
                          issueId={issueId}
                          // Known only by its number when no spec states it.
                          criterion={row.text ?? row.id}
                          position={rows.indexOf(row)}
                          current={ownVerdict(row.verdict)}
                        />
                      ) : null
                    }
                    older={older}
                    changed={changed}
                    play={playing.has(row.id) ? "now" : playing.size > 0 && !row.verdict ? "next" : null}
                    unread={unreadable}
                    onFile={openFile}
                    onComment={onComment}
                  />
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

/** What a person said of a criterion, as the buttons show it. */
const ownVerdict = (verdict: ServerVerdict | null) => (verdict?.byType !== "member" ? null : verdict.value === "held" ? "pass" : "fail");

const TABLE_COLUMNS = "grid grid-cols-[3.25rem_minmax(0,1fr)_auto] items-start gap-x-3 @lg:grid-cols-[3.25rem_minmax(0,1fr)_10rem_6rem]";

const BADGE = "rounded-md px-1.5 text-micro leading-5 font-semibold";
const BADGES: Record<Verdict, string> = {
  held: "bg-muted text-muted-foreground",
  not_held: "bg-destructive/10 text-destructive",
  not_proven: "bg-warning/15 text-warning",
};

function CriterionLine({ row, plain, table, actions, older, changed, play, unread, onFile, onComment }: {
  row: CriterionState;
  plain: boolean;
  table: boolean;
  /** A person's own verdict buttons, shown on the open line. */
  actions: ReactNode;
  older: boolean;
  changed: boolean;
  /** While an agent goes through the criteria: the one it checks, and those it has not reached. */
  play: "now" | "next" | null;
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
  const notes = [changed && t(($) => $.proof.changed), older && t(($) => $.proof.older), !play && !proof && !unread("proof") && t(($) => $.proof.none)].filter(Boolean);
  // Held without a proof: somebody checked it all the same.
  const quiet = !changed && !older && verdict?.value === "held";

  const PlainIcon = verdict?.value === "held" ? CheckCircle2 : verdict?.value === "not_held" ? XCircle : Circle;
  const plainTone = verdict?.value === "held" ? "text-success" : verdict?.value === "not_held" ? "text-destructive" : "text-faint-foreground";

  const detail = open ? (
    <div className={cn("flex flex-col gap-2 pb-3 text-body", plain ? "pl-7" : table ? "pl-16" : "px-3")}>
      {(plain || table) && verdict ? <p className="text-caption text-muted-foreground">{[verdictName(verdict.value), verdictBy].join(" ")}</p> : null}
      {verdict?.note ? <p className="whitespace-pre-line text-muted-foreground">{verdict.note}</p> : null}
      {proof ? <ProofDetail proof={proof} older={older} onFile={onFile} /> : null}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground">
        {proof ? <LinkButton onClick={() => onComment(proof.commentId)}>{t(($) => $.proof.see_proof, { name: getAgentName(proof.by) })}</LinkButton> : null}
        {verdict?.commentId ? <LinkButton onClick={() => onComment(verdict.commentId)}>{t(($) => $.proof.see_verdict, { name: verdictBy })}</LinkButton> : null}
      </div>
      {actions}
    </div>
  ) : null;

  if (table) {
    return (
      <li data-criterion={row.id}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={cn(TABLE_COLUMNS, "w-full rounded-xs py-2 text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring")}
        >
          <span className="font-mono text-caption leading-5 text-muted-foreground">{row.id}</span>
          <span className="min-w-0">
            <span className={cn("block text-label leading-5", !open && "line-clamp-2")}>{row.text}</span>
            {notes.length > 0 ? <span className={cn("block text-caption", quiet ? "text-muted-foreground" : "text-warning")}>{notes.join(", ")}</span> : null}
          </span>
          <span className="hidden min-w-0 truncate text-label leading-5 text-muted-foreground @lg:block">
            {play === "now" ? t(($) => $.proof.playing_now) : proof ? proof.text.split("\n")[0] || files.map((f) => f.filename).join(", ") : unread("proof") ? "" : t(($) => $.proof.not_yet)}
          </span>
          <span className="flex justify-end">
            {play ? (
              <span className={cn(BADGE, "bg-brand/15 text-brand")}>{play === "now" ? t(($) => $.proof.playing) : t(($) => $.proof.to_play)}</span>
            ) : verdict ? (
              <span className={cn(BADGE, BADGES[verdict.value])}>{verdictName(verdict.value)}</span>
            ) : unread("verdict") ? null : (
              <span className="text-caption leading-5 text-muted-foreground">{t(($) => $.proof.unchecked)}</span>
            )}
          </span>
        </button>
        {detail}
      </li>
    );
  }

  return (
    <li data-criterion={row.id} className="relative">
      <div
        className={cn(
          "grid items-start gap-x-3 gap-y-1",
          plain
            ? "grid-cols-[auto_minmax(0,1fr)_auto_auto] py-1"
            : "grid-cols-[minmax(0,1fr)_auto] px-3 py-2 @lg:grid-cols-[minmax(0,1fr)_auto_8rem]",
        )}
      >
        {plain ? <PlainIcon aria-hidden className={cn("mt-1 size-4 shrink-0", plainTone)} /> : null}
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="min-w-0 rounded-xs text-left outline-none after:absolute after:inset-x-0 after:top-0 after:h-10 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className={cn("text-body", !open && "line-clamp-2", open && "whitespace-pre-line")}>
            <span className={cn("mr-2 text-caption tabular-nums text-muted-foreground", plain && "sr-only")}>{row.id}</span>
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
        <span
          className={cn(
            "flex min-w-0 items-center gap-1.5 text-caption",
            plain ? "min-h-6 justify-end text-muted-foreground" : "col-span-2 @lg:col-span-1 @lg:min-h-6",
          )}
        >
          {plain ? (
            verdict ? verdictName(verdict.value) : unread("verdict") ? null : t(($) => $.proof.unchecked)
          ) : verdict && mark ? (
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
      {detail}
    </li>
  );
}

/** Pictures and videos, then what only has a name to show. */
function byKind(files: readonly Attachment[]): [Attachment[], Attachment[]] {
  const seen = (file: Attachment) => ["image", "video"].includes(getPreviewKind(file.content_type, file.filename) ?? "");
  return [files.filter(seen), files.filter((f) => !seen(f))];
}

/** Whether any criterion has a picture or a video to show. */
export const picturesOf = (rows: readonly CriterionState[]): number => new Set(rows.flatMap((row) => byKind(row.proof?.files ?? [])[0].map((file) => file.id))).size;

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

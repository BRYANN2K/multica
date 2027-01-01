// The first page of a review: what moved since the last read, what changes for
// the user, what the agent chose alone, then the files in the order to read
// them. The whole list and every diff stay under it.

import { useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { issuePullRequestSummariesOptions } from "@multica/core/github/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { readChoices } from "@multica/core/issues/choices";
import { cells, identifiers } from "@multica/core/issues/criteria";
import { readingOrder, sharedFiles, type ReadingLine, type ReadingReason, type RefusedCriterion } from "@multica/core/issues/file-order";
import { countHeld, type CardCriteria } from "@multica/core/issues/proofs";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { Issue, TimelineEntry } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Check } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { ReadonlyContent } from "@multica/views/editor";
import { useT } from "@multica/views/i18n";
import { CriteriaSection, ProofPictures, useCardCriteria } from "@multica/views/issues/components/criteria";
import { AppLink, useNavigation } from "@multica/views/navigation";
import { useFirstRows } from "@multica/views/projects/plan";
import type { ForkChangedFile } from "@shared/fork-workbench";
import { ChangeMark, LineCounts } from "../shared/change-mark";
import { isOpen } from "../shared/issue-pulls";
import { openPullsOptions } from "../shared/queries";
import { splitPath } from "./review-model";

const NO_TIMELINE: TimelineEntry[] = [];

export interface Guide {
  criteria: CardCriteria;
  timeline: readonly TimelineEntry[];
  lines: ReadingLine<ForkChangedFile>[];
}

/** What is written about each criterion that is not held: its sentence, its proof and its verdict. */
function refusedOf({ rows }: CardCriteria, timeline: readonly TimelineEntry[]): RefusedCriterion[] {
  return rows
    .filter(({ verdict }) => verdict && verdict.value !== "held")
    .map(({ id, text, proof, verdict }) => {
      const said = (timeline.find((e) => e.id === verdict!.commentId)?.content ?? "")
        .split("\n")
        .filter((line) => cells(line)?.some((cell) => identifiers(cell)?.includes(id)));
      return { id, text: [text ?? "", proof?.text ?? "", proof?.redo ?? "", ...said].join("\n") };
    });
}

export function useGuide(issue: Issue, repo: string, number: number, files: readonly ForkChangedFile[], viewed: Record<string, string>): Guide {
  const wsId = useWorkspaceId();
  const { data: timeline = NO_TIMELINE } = useQuery(issueTimelineOptions(issue.id));
  const criteria = useCardCriteria(issue, timeline);

  const { data: summaries } = useQuery(issuePullRequestSummariesOptions(wsId));
  const others = useMemo(() => {
    const open = Object.values(summaries ?? {})
      .flat()
      .filter((pr) => pr.provider === "github" && `${pr.repo_owner}/${pr.repo_name}` === repo && pr.number !== number && isOpen({ state: pr.state as "open" }));
    return [...new Set(open.map((pr) => pr.number))].sort((a, b) => a - b);
  }, [summaries, repo, number]);
  const { data: read } = useQuery(openPullsOptions(repo, others));

  const lines = useMemo(
    () => readingOrder(files, { viewed, refused: refusedOf(criteria, timeline), shared: sharedFiles(read ?? []) }),
    [files, viewed, criteria, timeline, read],
  );
  return { criteria, timeline, lines };
}

/** `9 of 12 criteria held`. Nothing when no table could be read with certainty. */
export function HeldCount({ criteria: { rows, unread } }: { criteria: CardCriteria }) {
  const { t } = useT("workbench");
  if (rows.length === 0) return <>{t(($) => $.guide.no_criteria)}</>;
  if (unread.some(({ what }) => what === "verdict")) return <>{t(($) => $.guide.unreadable)}</>;
  if (!rows.some(({ verdict }) => verdict)) return <>{t(($) => $.guide.not_checked, { count: rows.length })}</>;
  const held = countHeld(rows);
  return <span className={cn(held < rows.length && "text-warning")}>{t(($) => $.guide.held, { held, total: rows.length })}</span>;
}

function Part({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-body font-medium">{title}</h2>
        {note}
      </div>
      {children}
    </section>
  );
}

export function ReviewGuide({
  issue,
  guide,
  onFile,
  onReadInOrder,
}: {
  issue: Issue;
  guide: Guide;
  onFile: (path: string) => void;
  /** Shows the files in this order, on the first one left to read. */
  onReadInOrder: () => void;
}) {
  const { t } = useT("workbench");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const { getAgentName } = useActorName();
  const words = usePlanStore((s) => s.settings.choiceWords);
  const { criteria, timeline, lines } = guide;
  const choices = useMemo(() => readChoices(timeline, words), [timeline, words]);
  const comment = (id: string) => `${paths.issueDetail(issueRouteRef(issue))}#comment-${id}`;
  const moved = lines.filter(({ reason }) => reason.kind === "moved");
  const pictured = criteria.rows.some(({ proof }) => proof?.files.length);

  return (
    <div className="flex flex-col gap-6 border-b px-4 py-4">
      {moved.length > 0 ? (
        <Part title={t(($) => $.guide.moved, { count: moved.length })}>
          <Lines lines={moved} onFile={onFile} />
        </Part>
      ) : null}
      <Part
        title={t(($) => $.guide.what)}
        note={
          // The table below gives the count itself; without criteria there is no table.
          criteria.rows.length === 0 ? (
            <span className="text-label text-muted-foreground">
              <HeldCount criteria={criteria} />
            </span>
          ) : null
        }
      >
        {pictured ? <ProofPictures rows={criteria.rows} /> : <p className="text-body text-muted-foreground">{t(($) => $.guide.no_picture)}</p>}
        <div className="[&>section]:mt-2">
          <CriteriaSection issue={issue} timeline={timeline} onComment={(id) => push(comment(id))} />
        </div>
      </Part>
      <Part
        title={t(($) => $.guide.choices)}
        note={
          choices ? (
            <AppLink href={comment(choices.commentId)} className="rounded-xs text-label text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              {t(($) => $.guide.said_by, { agent: getAgentName(choices.by) })}
            </AppLink>
          ) : null
        }
      >
        {choices ? <ReadonlyContent content={choices.text} /> : <p className="text-body text-muted-foreground">{t(($) => $.guide.none_declared)}</p>}
      </Part>
      <Part
        title={t(($) => $.guide.order)}
        note={
          <Button size="xs" variant="outline" className="ml-auto" onClick={onReadInOrder}>
            {t(($) => $.guide.read_in_order)}
          </Button>
        }
      >
        <Lines lines={lines} onFile={onFile} />
      </Part>
    </div>
  );
}

function useReasonText(): (reason: ReadingReason) => string {
  const { t } = useT("workbench");
  return (reason) => {
    if (reason.kind === "refused") return t(($) => $.guide.reason.refused, { ids: reason.ids.join(", ") });
    if (reason.kind === "shared") return t(($) => $.guide.reason.shared, { numbers: reason.numbers.map((n) => `#${n}`).join(", ") });
    return t(($) => $.guide.reason[reason.kind]);
  };
}

const URGENT = new Set<ReadingReason["kind"]>(["moved", "refused", "shared"]);

function Lines({ lines, onFile }: { lines: readonly ReadingLine<ForkChangedFile>[]; onFile: (path: string) => void }) {
  const { t } = useT("workbench");
  const reasonText = useReasonText();
  const { shown, button } = useFirstRows(lines);
  return (
    <div className="@container overflow-hidden rounded-card border bg-card shadow-surface">
      <ol className="divide-y">
        {shown.map(({ file, reason, read }) => {
          const { dir, name } = splitPath(file.path);
          return (
            <li key={file.path}>
              <button
                type="button"
                title={file.path}
                onClick={() => onFile(file.path)}
                className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 px-3 py-1.5 text-left text-label outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset @md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto]"
              >
                <ChangeMark status={file.status} />
                <span className={cn("truncate", read && "text-muted-foreground")}>
                  {name} <span className="text-caption text-muted-foreground">{dir.slice(0, -1)}</span>
                </span>
                <span className={cn("order-last col-span-2 col-start-2 truncate @md:order-none @md:col-span-1 @md:col-start-auto", URGENT.has(reason.kind) ? "text-warning" : "text-muted-foreground")}>
                  {reasonText(reason)}
                </span>
                <span className="flex w-20 justify-end text-caption">
                  {read ? <Check aria-label={t(($) => $.review.viewed)} className="size-3.5 text-success" /> : <LineCounts added={file.additions} removed={file.deletions} />}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {button}
    </div>
  );
}

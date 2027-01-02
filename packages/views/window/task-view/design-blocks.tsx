"use client";

/**
 * Under the screens of the design documents: what they take from the design
 * system, where it is written, the rules proposed for it and what the studio
 * that follows receives. A block whose source is absent says which, with what
 * fills it.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  designHandoff,
  designSystemUse,
  fileChange,
  githubFileUrl,
  proposedRules,
  sanitizeCanvasText,
  studioAfter,
  type CanvasComponentSummary,
  type FileChange,
} from "@multica/core/design-canvas";
import { issueLinksOptions } from "@multica/core/delivery/queries";
import { dossierLeaving, isDossier, parseDossier } from "@multica/core/dossier";
import { projectPipelineOptions } from "@multica/core/factory/queries";
import { useWorkspaceId } from "@multica/core/hooks";
import { readChoices } from "@multica/core/issues/choices";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { Issue, TimelineEntry } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowRight, BookOpen, Check, Component, FileText, Layers, ListChecks, TriangleAlert } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { PatchView } from "../../issues/components/pull-request-diff";
import { useNavigation } from "../../navigation";
import { ViewBox, ViewLine } from "./shell";
import type { TaskDesignFile, TaskScreens } from "./use-design-docs";

const NO_TIMELINE: TimelineEntry[] = [];
const quiet = "text-label text-muted-foreground";

function Mark({ tone, children }: { tone?: "success" | "warning"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "ml-auto shrink-0 rounded-sm px-1.5 py-0.5 text-micro font-medium",
        tone === "success" ? "bg-success/15 text-success" : tone === "warning" ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

export function DesignSystemBox({ issue, screens }: { issue: Issue; screens: TaskScreens }) {
  const { t } = useT("factory");
  const { overview } = screens;
  const tokens = overview?.tokens ?? [];
  const use = designSystemUse(
    screens.screens.map((s) => s.frame),
    overview?.components ?? [],
    tokens,
    Date.parse(issue.created_at),
  );
  const rows: [CanvasComponentSummary, string, "success" | "warning" | undefined][] = [
    ...use.added.map((c) => [c, t(($) => $.view.canvas_docs.system_added), "success"] as [CanvasComponentSummary, string, "success"]),
    ...use.changed.map((c) => [c, t(($) => $.view.canvas_docs.system_changed), "warning"] as [CanvasComponentSummary, string, "warning"]),
    ...use.reused.map((c) => [c, t(($) => $.view.canvas_docs.system_reused), undefined] as [CanvasComponentSummary, string, undefined]),
  ];
  return (
    <ViewBox icon={Component} title={t(($) => $.view.canvas_docs.system_title)} aside={rows.length || undefined}>
      {screens.loading ? (
        <p className={quiet}>{t(($) => $.view.loading)}</p>
      ) : !overview || screens.screens.length === 0 ? (
        <p className={quiet}>{t(($) => $.view.canvas_docs.system_need_screens)}</p>
      ) : (
        <>
          {rows.length === 0 ? (
            <p className={quiet}>{t(($) => $.view.canvas_docs.system_none)}</p>
          ) : (
            <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
              {rows.map(([component, label, tone]) => (
                <li key={component.id} className="flex min-w-0 items-center gap-2 text-label">
                  <span dir="auto" className="min-w-0 truncate">
                    {component.name || t(($) => $.view.canvas.plain_element)}
                  </span>
                  {component.imported && (
                    <span className="shrink-0 text-caption text-muted-foreground">{t(($) => $.view.canvas_docs.system_imported)}</span>
                  )}
                  <Mark tone={tone}>{label}</Mark>
                </li>
              ))}
            </ul>
          )}
          <p className="text-caption break-words text-muted-foreground">
            {tokens.length === 0
              ? t(($) => $.view.canvas_docs.tokens_none)
              : use.changedTokens.length === 0
                ? t(($) => $.view.canvas_docs.tokens_same)
                : t(($) => $.view.canvas_docs.tokens_changed, { names: use.changedTokens.map((token) => token.name).join(", ") })}
          </p>
        </>
      )}
    </ViewBox>
  );
}

function FileFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useT("factory");
  return (
    <p role="alert" className={cn(quiet, "flex flex-wrap items-center gap-2")}>
      {t(($) => $.view.canvas_docs.pull_failed)}
      <Button size="xs" variant="outline" onClick={onRetry}>
        {t(($) => $.view.retry)}
      </Button>
    </p>
  );
}

function NoRepository({ issue }: { issue: Issue }) {
  const { t } = useT("factory");
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  return (
    <>
      <p className={quiet}>{t(($) => $.view.canvas_docs.no_repo)}</p>
      <Button size="xs" variant="outline" className="self-start" onClick={() => push(paths.projectDetail(issue.project_id!))}>
        {t(($) => $.view.canvas.open_setting)}
      </Button>
    </>
  );
}

export function WhereWrittenBox({ issue, screens, design }: { issue: Issue; screens: TaskScreens; design: TaskDesignFile }) {
  const { t } = useT("factory");
  const { file, pull, files } = design;
  const words: Record<FileChange, [string, "success" | "warning" | undefined]> = {
    added: [t(($) => $.view.canvas_docs.file_added), "success"],
    changed: [t(($) => $.view.canvas_docs.file_changed), "warning"],
    removed: [t(($) => $.view.canvas_docs.file_removed), "warning"],
    unchanged: [t(($) => $.view.canvas_docs.file_unchanged), undefined],
  };
  // The canvas names the source file of a component: no other path is known.
  const used = new Set(screens.screens.flatMap((s) => s.frame.componentIds ?? []));
  const paths = new Set([
    ...(file ? [file.path] : []),
    ...(screens.overview?.components ?? []).flatMap((c) => (used.has(c.id) && c.codePath ? [c.codePath] : [])),
  ]);
  // Without a whole reading of the pull request, nothing is called unchanged.
  const known = !!pull && !design.loading && !design.failed;
  return (
    <ViewBox icon={BookOpen} title={t(($) => $.view.canvas_docs.where_title)} aside={file ? paths.size : undefined}>
      {!file ? (
        <NoRepository issue={issue} />
      ) : (
        <>
          <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
            {[...paths].map((path) => {
              const href = githubFileUrl(file.resource.resource_ref.url, path, pull?.state !== "merged" ? pull?.branch || undefined : undefined);
              const state = known ? words[fileChange(files, path).change] : null;
              return (
                <li key={path} className="flex min-w-0 items-center gap-2 font-mono text-caption">
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noreferrer noopener"
                      title={path}
                      className="min-w-0 truncate rounded-xs underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {path}
                    </a>
                  ) : (
                    <span title={path} className="min-w-0 truncate">
                      {path}
                    </span>
                  )}
                  {state && <Mark tone={state[1]}>{state[0]}</Mark>}
                </li>
              );
            })}
          </ul>
          {design.failed ? (
            <FileFailed onRetry={design.retry} />
          ) : (
            <p className="text-caption text-muted-foreground">
              {design.loading
                ? t(($) => $.view.loading)
                : pull
                  ? t(($) => $.view.canvas_docs.in_pull, { number: pull.number })
                  : t(($) => $.view.canvas_docs.no_pull)}
            </p>
          )}
        </>
      )}
    </ViewBox>
  );
}

export function ProposedRulesBox({
  issue,
  design,
  onAsk,
  asking,
}: {
  issue: Issue;
  design: TaskDesignFile;
  /** Writes in the task's chat; absent for someone who only looks. */
  onAsk?: (message: string) => void;
  asking: boolean;
}) {
  const { t } = useT("factory");
  const [shown, setShown] = useState(false);
  const [mode, setMode] = useState<"unified" | "split">("unified");
  const { file, pull } = design;
  const diff = design.change?.file;
  const rules = proposedRules(diff?.patch);
  const name = file?.path.split("/").at(-1);
  return (
    <ViewBox
      icon={FileText}
      title={name ? t(($) => $.view.canvas_docs.rules_title, { file: name }) : t(($) => $.view.canvas_docs.rules_title_plain)}
      aside={rules.length || undefined}
      tone="success"
    >
      {!file ? (
        <NoRepository issue={issue} />
      ) : design.failed ? (
        <FileFailed onRetry={design.retry} />
      ) : design.loading ? (
        <p className={quiet}>{t(($) => $.view.loading)}</p>
      ) : diff ? (
        <>
          {rules.length === 0 && <p className={quiet}>{t(($) => $.view.canvas_docs.rules_no_addition)}</p>}
          <ul className="flex flex-col divide-y">
            {rules.map((rule, i) => (
              <li key={`${i}:${rule}`} className="flex min-w-0 items-start gap-2 py-1.5 text-label">
                <Check aria-hidden className="mt-0.75 size-3.5 shrink-0 text-success" />
                <span dir="auto" className="min-w-0 flex-1 break-words">
                  {rule}
                </span>
                {onAsk && pull?.state !== "merged" && (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={asking}
                    onClick={() => onAsk(t(($) => $.view.canvas_docs.rules_remove_message, { file: file.path, rule }))}
                  >
                    {t(($) => $.view.canvas_docs.rules_remove)}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-caption text-muted-foreground">{t(($) => $.view.canvas_docs.rules_in, { number: pull!.number })}</p>
            <Button size="xs" variant="outline" className="ml-auto" aria-expanded={shown} onClick={() => setShown(!shown)}>
              {shown ? t(($) => $.view.canvas_docs.rules_hide) : t(($) => $.view.canvas_docs.rules_show)}
            </Button>
          </div>
          {shown && (
            <div className="flex h-72 min-w-0 overflow-hidden rounded-md border">
              <PatchView file={diff} mode={mode} setMode={setMode} />
            </div>
          )}
        </>
      ) : (
        <>
          <p className={quiet}>
            {pull ? t(($) => $.view.canvas_docs.rules_none_pull, { number: pull.number }) : t(($) => $.view.canvas_docs.rules_none)}
          </p>
          {onAsk && (
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              disabled={asking}
              onClick={() => onAsk(t(($) => $.view.canvas_docs.rules_ask_message, { file: file.path }))}
            >
              {t(($) => $.view.canvas_docs.rules_ask)}
            </Button>
          )}
        </>
      )}
    </ViewBox>
  );
}

/** Nothing for a task of the last studio, or outside of a pipeline: nobody receives it. */
export function NextReceivesBox({
  issue,
  workflowId,
  screens,
  design,
}: {
  issue: Issue;
  workflowId: string | undefined;
  screens: TaskScreens;
  design: TaskDesignFile;
}) {
  const { t } = useT("factory");
  const { t: dossier } = useT("dossier");
  const wsId = useWorkspaceId();
  const pipeline = useQuery({ ...projectPipelineOptions(wsId, issue.project_id ?? ""), enabled: !!issue.project_id });
  const { data: timeline = NO_TIMELINE } = useQuery(issueTimelineOptions(issue.id));
  const { rows } = useCardCriteria(issue, timeline);
  const choiceWords = usePlanStore((s) => s.settings.choiceWords);
  const { data: links } = useQuery(issueLinksOptions(wsId, issue.id));
  const studio = studioAfter(pipeline.data?.studios, workflowId);
  if (!studio) return null;

  // What was sent is what it received; before that, what it would.
  const sent = links?.came_out.findLast((link) => link.kind === "passed" && link.contract)?.contract;
  const contract = sent ?? designHandoff({
    screens: screens.screens.map(({ frame, link, status, missing }) => ({
      name: sanitizeCanvasText(frame.name, 120) || t(($) => $.view.canvas.plain_frame),
      url: link,
      category: status.category,
      missing,
    })),
    criteria: rows,
    choices: readChoices(timeline, choiceWords)?.text ?? null,
    words: {
      notApproved: (screen) => t(($) => $.view.canvas_docs.next_not_approved, { screen }),
      missing: (screen, state) => t(($) => $.view.canvas_docs.next_missing, { screen, state }),
    },
  });
  const contested = sent ? sent.contested : isDossier(issue.description) ? dossierLeaving(parseDossier(issue.description).sections).contested : [];
  const passed = contract.criteria.filter((c) => c.result === "pass").length;
  const changed = design.change?.file && design.pull;
  return (
    <ViewBox icon={ArrowRight} title={t(($) => $.view.canvas_docs.next_title, { studio: studio.name })}>
      <p className="text-caption text-muted-foreground">{t(($) => $.view.canvas_docs.next_lead)}</p>
      <ViewLine
        icon={contract.links.length > 0 ? Check : Layers}
        tone={contract.links.length > 0 ? "success" : "muted"}
        note={
          contract.links.length > 0 && (
            <span className="flex flex-wrap gap-x-3">
              {contract.links.map(({ label, url }) => (
                <a key={url} href={url} target="_blank" rel="noreferrer noopener" className="rounded-xs underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  {label}
                </a>
              ))}
            </span>
          )
        }
      >
        {contract.links.length > 0 ? t(($) => $.view.canvas_docs.next_screens) : t(($) => $.view.canvas_docs.next_screens_none)}
      </ViewLine>
      <ViewLine icon={contract.criteria.length > 0 && passed === contract.criteria.length ? Check : ListChecks} tone={contract.criteria.length > 0 && passed === contract.criteria.length ? "success" : "muted"}>
        {contract.criteria.length > 0
          ? t(($) => $.view.canvas_docs.next_criteria, { passed, total: contract.criteria.length })
          : t(($) => $.view.canvas_docs.next_criteria_none)}
      </ViewLine>
      {contract.decided.length > 0 && (
        <ViewLine icon={Check} tone="success" note={<List items={contract.decided} />}>
          {t(($) => $.view.canvas_docs.next_decided)}
        </ViewLine>
      )}
      {changed && (
        <ViewLine icon={Check} tone="success">
          {t(($) => $.view.canvas_docs.next_rules, { file: design.file!.path, number: changed.number })}
        </ViewLine>
      )}
      {contested.length > 0 && (
        <ViewLine
          icon={TriangleAlert}
          tone="warning"
          note={<List items={contested.map((c) => dossier(($) => $.pass.contested_by, { section: c.section, name: c.by, text: c.text }))} />}
        >
          {dossier(($) => $.pass.contested)}
        </ViewLine>
      )}
      {contract.not_checked.length > 0 && (
        <ViewLine icon={TriangleAlert} tone="warning" note={<List items={contract.not_checked} />}>
          {t(($) => $.view.canvas_docs.next_left)}
        </ViewLine>
      )}
    </ViewBox>
  );
}

const List = ({ items }: { items: readonly string[] }) => (
  <ul>
    {items.map((item, i) => (
      <li key={i} dir="auto">
        {item}
      </li>
    ))}
  </ul>
);

/** Sends a request to the task's chat and says whether it left. */
export function useAskInChat(send: (message: string) => Promise<boolean>) {
  const { t } = useT("factory");
  const [asking, setAsking] = useState(false);
  const ask = async (message: string) => {
    if (asking) return;
    setAsking(true);
    const sent = await send(message).catch(() => false);
    setAsking(false);
    if (sent) toast.success(t(($) => $.view.canvas_docs.ask_missing_sent));
    else toast.error(t(($) => $.view.canvas.read_notes_failed));
  };
  return { ask, asking };
}

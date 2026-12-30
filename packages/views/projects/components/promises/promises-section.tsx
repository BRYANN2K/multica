"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { useWorkspaceId } from "@multica/core/hooks";
import { useModalStore } from "@multica/core/modals";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import {
  dayOf,
  daysSince,
  isActive,
  lastSeen,
  promiseKey,
  standingOf,
  type KeptPromise,
  type PromiseResult,
  type PromiseRunState,
  type PromiseStanding,
} from "@multica/core/projects/promises";
import type { Project } from "@multica/core/types";
import { useT } from "../../../i18n";
import { AppLink } from "../../../navigation";
import { CardLink } from "../plan/card-link";
import { usePlanHost } from "../plan/plan-host";
import { useFirstRows } from "../plan/show-more";
import { RESULTS_PATH } from "../scoreboard/results-path";
import { CELL, HEAD, Section } from "../scoreboard/section";
import { keepingKey } from "./keeper";
import { useNotePromise, useRegisters, type ProjectPromises } from "./register";

const RUNS_KEY = ["promise-runs"] as const;
const NOTHING: PromiseRunState = { results: [], running: [], waiting: 0, held: false, errors: [] };

function usePromiseRuns(): PromiseRunState {
  const host = usePlanHost().promises;
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: RUNS_KEY, queryFn: () => host!.state(), enabled: !!host, staleTime: Infinity });
  useEffect(() => host?.onChange((state) => qc.setQueryData(RUNS_KEY, state)), [host, qc]);
  return data ?? NOTHING;
}

interface Standing {
  promise: KeptPromise;
  project: Project;
  standing: PromiseStanding;
  result: PromiseResult | undefined;
}

/** What needs a person comes first. The ones nobody looked at for the longest lead theirs. */
const ORDER: PromiseStanding[] = ["broken", "unstable", "unchecked", "never", "look"];
const COLUMNS = ["held", "broken", "unstable", "look", "untold"] as const;
/** `untold` gathers those nothing can be said of yet. */
const columnOf = (standing: PromiseStanding): (typeof COLUMNS)[number] =>
  standing === "held" || standing === "broken" || standing === "unstable" || standing === "look" ? standing : "untold";

function standings({ project, register }: ProjectPromises, results: ReadonlyMap<string, PromiseResult>): Standing[] {
  return register.promises
    .filter(isActive)
    .map((promise) => ({ promise, project, standing: standingOf(promise, results), result: results.get(promiseKey(promise)) }));
}

/** In the heading of a project's plan: nothing while its promises hold. */
export function BrokenPromises({ projectId }: { projectId: string }) {
  const { t } = useT("plan");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { all } = useRegisters(wsId);
  const { results } = usePromiseRuns();
  const own = all.find(({ project }) => project.id === projectId);
  const broken = own ? standings(own, new Map(results.map((r) => [r.key, r]))).filter(({ standing }) => standing === "broken").length : 0;
  if (broken === 0) return null;
  return (
    <AppLink
      href={paths.host(RESULTS_PATH)}
      className="shrink-0 rounded-sm text-body text-destructive outline-none hover:underline focus-visible:ring-1 focus-visible:ring-ring"
    >
      {t(($) => $.promise.count_broken, { count: broken })}
    </AppLink>
  );
}

/** What was promised when each card was done, and whether it still holds. */
export function ProjectPromisesSection() {
  const { t } = useT("plan");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const guest = useIsGuest(wsId);
  const host = usePlanHost().promises;
  const { all, failed } = useRegisters(wsId);
  const runs = usePromiseRuns();
  const { data: problem } = useQuery<string | null>({ queryKey: keepingKey(wsId), queryFn: () => null, enabled: false });
  const again = useMutation({ mutationFn: () => host!.run() });

  const rows = useMemo(() => {
    const results = new Map(runs.results.map((r) => [r.key, r]));
    return all.map((one) => ({ ...one, standings: standings(one, results) }));
  }, [all, runs.results]);
  const toSee = useMemo(
    () =>
      rows
        .flatMap(({ standings: found }) => found)
        .filter(({ standing }) => ORDER.includes(standing))
        .sort((a, b) => ORDER.indexOf(a.standing) - ORDER.indexOf(b.standing) || lastSeen(a.promise).localeCompare(lastSeen(b.promise))),
    [rows],
  );
  const { shown, button } = useFirstRows(toSee);
  const commands = rows.some(({ standings: found }) => found.some(({ promise }) => promise.command !== null));
  if (rows.length === 0 && !failed && !problem) return null;

  const doing = runs.running.length > 0
    ? t(($) => $.promise.running, { count: runs.running.length + runs.waiting })
    : runs.held
      ? t(($) => $.promise.held_back, { count: runs.waiting })
      : null;
  return (
    <Section title={t(($) => $.promise.title)} hint={t(($) => $.promise.hint)}>
      {failed && <p role="alert" className="text-label text-warning">{t(($) => $.promise.failed)}</p>}
      {problem && <p role="alert" className="text-label text-warning">{t(($) => $.promise.problem, { message: problem })}</p>}
      {runs.errors.map(({ repo, message }) => (
        <p key={repo} role="alert" className="text-label text-warning">{t(($) => $.promise.repo_error, { repo, message })}</p>
      ))}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-card border bg-card shadow-surface">
          <table className="w-full min-w-lg text-label">
            <thead>
              <tr>
                <th scope="col" className={cn(HEAD, "text-left")}>{t(($) => $.promise.project)}</th>
                {COLUMNS.map((column) => (
                  <th key={column} scope="col" className={HEAD}>{t(($) => $.promise.column[column])}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ project, register, standings: found }) => (
                <tr key={project.id} className="border-t">
                  <th scope="row" className="px-3 py-1.5 text-left font-normal">
                    <AppLink
                      href={paths.docDetail(register.docId)}
                      className="rounded-sm underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {project.title}
                    </AppLink>
                    {register.unread > 0 && <span className="ml-2 text-warning">{t(($) => $.promise.unread, { count: register.unread })}</span>}
                  </th>
                  {COLUMNS.map((column) => {
                    const count = found.filter(({ standing }) => columnOf(standing) === column).length;
                    return (
                      <td key={column} className={cn(CELL, count === 0 && "text-muted-foreground", column === "broken" && count > 0 && "font-medium text-destructive")}>
                        {count}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {host && commands && (
        <div className="flex min-h-7 items-center gap-3 text-label text-muted-foreground">
          <p role="status" className="min-w-0 flex-1">{doing}</p>
          {!guest && (
            <Button size="xs" variant="outline" disabled={again.isPending || doing !== null} onClick={() => again.mutate()}>
              {t(($) => $.promise.run)}
            </Button>
          )}
        </div>
      )}
      {shown.length > 0 && (
        <ul className="overflow-hidden rounded-card border bg-card shadow-surface">
          {shown.map((one) => (
            <PromiseRow key={promiseKey(one.promise)} {...one} wsId={wsId} readOnly={guest} />
          ))}
          {button && <li>{button}</li>}
        </ul>
      )}
    </Section>
  );
}

function PromiseRow({ promise, project, standing, result, wsId, readOnly }: Standing & { wsId: string; readOnly: boolean }) {
  const { t } = useT("plan");
  const note = useNotePromise(wsId, project);
  const [withdrawing, setWithdrawing] = useState(false);
  const { id, sentence, card, issueId, code, command } = promise;
  const days = daysSince(lastSeen(promise), Date.now());
  const culprit = result?.culprit;

  const said = {
    broken: culprit ? t(($) => $.promise.broken_since, { title: culprit.title, commit: culprit.sha.slice(0, 7) }) : t(($) => $.promise.broken_alone),
    unstable: t(($) => $.promise.unstable),
    unchecked: t(($) => $.promise.unchecked),
    never: t(($) => $.promise.never),
    look: t(($) => $.promise.look, { count: days }),
    held: "",
    waiting: "",
  }[standing];

  const createTask = () =>
    useModalStore.getState().open("create-issue", {
      project_id: project.id,
      initial_title: t(($) => $.promise.task_title, { sentence }).slice(0, 200),
      initial_description: [
        `[${card}](mention://issue/${issueId}) ${id}: ${sentence}`,
        said,
        ...(culprit && code ? [`https://github.com/${code.repo}/commit/${culprit.sha}`] : []),
        `\`\`\`\n$ ${command}\n${result?.output.trim() ?? ""}\n\`\`\``,
      ].join("\n\n"),
    });

  return (
    <li data-testid="promise-row" data-standing={standing} className="flex flex-col gap-1 border-b px-4 py-3 text-label last:border-b-0">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-64 flex-1">
          <p className="text-body text-pretty">{sentence}</p>
          <p className="text-muted-foreground">
            <span className={cn(standing === "broken" && "text-destructive", standing === "unstable" && "text-warning")}>{said}</span>{" "}
            <CardLink card={{ id: issueId, identifier: card }} className="whitespace-nowrap tabular-nums underline decoration-border underline-offset-4">
              {card}
            </CardLink>{" "}
            <span className="whitespace-nowrap tabular-nums">{id}</span>
          </p>
        </div>
        {!readOnly && (
          <div className="flex shrink-0 gap-2">
            {standing === "broken" && (
              <Button size="xs" variant="outline" onClick={createTask}>{t(($) => $.promise.create)}</Button>
            )}
            {standing === "look" && (
              <Button size="xs" variant="outline" disabled={note.isPending || days === 0} onClick={() => note.mutate({ key: promiseKey(promise), note: { kind: "seen", on: dayOf(Date.now()) } })}>
                {t(($) => $.promise.still)}
              </Button>
            )}
            <Button size="xs" variant="ghost" onClick={() => setWithdrawing(true)}>{t(($) => $.promise.withdraw)}</Button>
          </div>
        )}
      </div>
      {result?.output && standing !== "look" && (
        <details>
          <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring">
            {t(($) => $.promise.output)}
          </summary>
          <pre className="mt-1 max-h-60 overflow-auto rounded-md bg-muted p-2 text-caption whitespace-pre-wrap">{`$ ${command}\n${result.output.trim()}`}</pre>
        </details>
      )}
      {note.isError && <p role="alert" className="text-destructive">{t(($) => $.promise.not_written, { message: note.error.message })}</p>}
      <AlertDialog open={withdrawing} onOpenChange={setWithdrawing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t(($) => $.promise.withdraw_title)}</AlertDialogTitle>
            <AlertDialogDescription>{t(($) => $.promise.withdraw_text)}</AlertDialogDescription>
          </AlertDialogHeader>
          <blockquote className="border-l-2 pl-3 text-body">{sentence}</blockquote>
          <AlertDialogFooter>
            <AlertDialogCancel>{t(($) => $.approve.cancel)}</AlertDialogCancel>
            <Button
              disabled={note.isPending}
              onClick={() => note.mutate({ key: promiseKey(promise), note: { kind: "withdrawn", on: dayOf(Date.now()) } }, { onSettled: () => setWithdrawing(false) })}
            >
              {t(($) => $.promise.withdraw)}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

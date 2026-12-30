// The app of each pull request of an issue, started from its exact commit.

import { useEffect, useRef, useState } from "react";
import { queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import { useTimeAgo, useT } from "@multica/views/i18n";
import type { IssueProofCode } from "@multica/views/platform";
import type { ForkRun } from "@shared/fork-runs";
import { readCode, useIssuePulls, type IssuePull } from "../shared/issue-pulls";
import { explain } from "../shared/known-errors";
import { openLink } from "../shared/open-tab";
import { useForkSettings } from "../shared/settings-store";
import { ticketAccountsOptions } from "../tickets/ticket-queries";
import { isBusy, isUp, plainTitle, pullsToRun } from "./run-model";

const api = () => window.desktopAPI.forkWorkbench.runs;

const RUNS_KEY = ["fork", "runs"] as const;
const runsOptions = () => queryOptions({ queryKey: RUNS_KEY, queryFn: () => api().list(), staleTime: Infinity });
const canRunOptions = (root: string, sha: string) =>
  queryOptions({
    queryKey: ["fork", "can-run", root, sha],
    queryFn: () => api().can(root, sha),
    enabled: Boolean(root && sha),
    staleTime: Infinity,
  });


const NO_RUNS: ForkRun[] = [];

function LogDialog({ run, title, onClose }: { run: ForkRun; title: string; onClose: () => void }) {
  const { t } = useT("workbench");
  const { data = "" } = useQuery({
    queryKey: ["fork", "run-log", run.key],
    queryFn: () => api().log(run.key),
    refetchInterval: isUp(run) ? 1000 : false,
    staleTime: 0,
  });
  const body = useRef<HTMLPreElement>(null);
  const followed = useRef(true);
  useEffect(() => {
    if (followed.current && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [data]);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogTitle className="truncate pr-8">{title}</DialogTitle>
        <DialogDescription>{run.reason ? explain(t, run.reason) : t(($) => $.runs.commit, { sha: run.sha.slice(0, 8) })}</DialogDescription>
        <pre
          ref={body}
          // A person can scroll it with the keyboard.
          tabIndex={0}
          aria-label={t(($) => $.runs.log)}
          onScroll={({ currentTarget: { scrollHeight, scrollTop, clientHeight } }) => {
            followed.current = scrollHeight - scrollTop - clientHeight < 24;
          }}
          className="h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-caption whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {data || t(($) => $.common.nothing_yet)}
        </pre>
      </DialogContent>
    </Dialog>
  );
}

function Action({ label, title, onClick }: { label: string; title?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="shrink-0 rounded-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {label}
    </button>
  );
}

function RunRow({ pull, run, onStart }: { pull: IssuePull; run: ForkRun | undefined; onStart: () => void }) {
  const { t } = useT("workbench");
  const timeAgo = useTimeAgo();
  const [logOpen, setLogOpen] = useState(false);
  const title = `#${pull.pr.number} ${plainTitle(pull.pr.title)}`;
  const busy = isBusy(run);
  const running = run?.phase === "running";
  const failed = run?.phase === "failed";
  const reason = failed ? explain(t, run.reason) : "";
  const behind = running && run.sha !== readCode(pull)?.headSha;
  return (
    <div className="px-2 py-1">
      <div className="flex min-h-7 items-center gap-2">
        {busy ? (
          <Spinner className="size-3.5 shrink-0" />
        ) : (
          <span
            aria-hidden="true"
            className={cn(
              "m-1 size-1.5 shrink-0 rounded-full",
              running ? "bg-success" : failed ? "bg-destructive" : "ring-1 ring-faint-foreground",
            )}
          />
        )}
        <span title={title} className={cn("min-w-0 flex-1 truncate text-label", !running && "text-muted-foreground")}>
          {title}
        </span>
        {busy ? (
          <span role="status" className="shrink-0 text-caption text-muted-foreground">
            {t(($) => $.runs.phase[run!.phase as "code" | "install" | "start"])}
          </span>
        ) : running ? (
          <Button variant="secondary" size="xs" onClick={() => openLink({ url: run.url })}>
            {t(($) => $.runs.open)}
          </Button>
        ) : (
          <Button variant="secondary" size="xs" aria-label={t(($) => $.runs.run_name, { name: title })} onClick={onStart}>
            {t(($) => $.runs.run)}
          </Button>
        )}
      </div>
      {run && run.phase !== "stopped" ? (
        <div className="flex items-center gap-2 pl-5.5 text-caption text-muted-foreground">
          <span className={cn("min-w-0 flex-1 truncate", failed && "text-destructive")} title={failed ? reason : run.sha}>
            {failed
              ? reason
              : `${run.sha.slice(0, 8)}, ${behind ? t(($) => $.runs.newer_code) : timeAgo(new Date(run.startedAt).toISOString())}`}
          </span>
          {running ? <Action label={t(($) => $.terminal.restart)} title={t(($) => $.runs.restart_hint)} onClick={onStart} /> : null}
          <Action label={t(($) => $.runs.log)} onClick={() => setLogOpen(true)} />
          {isUp(run) ? <Action label={t(($) => $.terminal.stop)} onClick={() => void api().stop(run.key)} /> : null}
        </div>
      ) : null}
      {logOpen && run ? <LogDialog run={run} title={title} onClose={() => setLogOpen(false)} /> : null}
    </div>
  );
}

/** The apps an issue can start on this machine. */
function useRunnable(issueId: string) {
  const qc = useQueryClient();
  const { pulls } = useIssuePulls(issueId);
  const { data: accounts } = useQuery(ticketAccountsOptions());
  const { data: runs = NO_RUNS } = useQuery(runsOptions());
  // Started from here: shown as soon as it answers, unless the reader left.
  const awaited = useRef(new Set<string>());

  useEffect(() => {
    const waiting = awaited.current;
    const stop = api().onChange((list) => {
      qc.setQueryData(RUNS_KEY, list);
      for (const { key, phase, url } of list) {
        if (isBusy({ phase } as ForkRun) || !waiting.delete(key)) continue;
        if (phase === "running" && useForkSettings.getState().openRuns) openLink({ url });
      }
    });
    // What changed while nothing listened.
    void qc.invalidateQueries({ queryKey: RUNS_KEY });
    return () => {
      stop();
      waiting.clear();
    };
  }, [qc]);

  const offered = pullsToRun(pulls, accounts?.github?.name, runs);
  const can = useQueries({ queries: offered.map((pull) => canRunOptions(pull.root, readCode(pull)?.headSha ?? "")) });
  return {
    pulls,
    apps: offered
      .filter((_, at) => can[at]?.data)
      .map((pull) => ({
        pull,
        run: runs.find((run) => run.key === pull.key),
        start: () => {
          awaited.current.add(pull.key);
          void api().start({ key: pull.key, root: pull.root, sha: readCode(pull)!.headSha });
        },
      })),
  };
}

export function useIssueRuns(issueId: string) {
  const { apps } = useRunnable(issueId);
  if (apps.length === 0) return null;
  return {
    live: apps.filter(({ run }) => isUp(run)).length,
    rows: apps.map(({ pull, run, start }) => <RunRow key={pull.key} pull={pull} run={run} onStart={start} />),
  };
}

/** Beside the proofs of an issue: its app, on the commit its pull request is at. */
export function useProofCode(issueId: string): IssueProofCode | null {
  const { t } = useT("workbench");
  const { pulls, apps } = useRunnable(issueId);
  if (pulls.length === 0) return null;
  const { run, start } = apps[0] ?? {};
  const running = run?.phase === "running";
  return {
    heads: pulls.flatMap((pull) => readCode(pull)?.headSha ?? []),
    app: start ? (
      <Button variant="secondary" size="xs" disabled={isBusy(run)} onClick={() => (running ? openLink({ url: run.url }) : start())}>
        {isBusy(run) ? <Spinner className="size-3" /> : null}
        {isBusy(run) ? t(($) => $.runs.phase[run!.phase as "code" | "install" | "start"]) : t(($) => $.runs.open_app)}
      </Button>
    ) : (
      <span className="text-caption text-muted-foreground">{t(($) => $.runs.no_app)}</span>
    ),
  };
}

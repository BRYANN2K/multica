"use client";

import { useQuery } from "@tanstack/react-query";
import { issueTasksOptions } from "@multica/core/issues/queries";
import { useActorName } from "@multica/core/workspace/hooks";
import { Play } from "@multica/ui/icons";
import { useTimeAgo, useT } from "../../i18n";
import { useWindowHost } from "../../window";
import { useBlockIssueId, usePanelContext } from "../panel-context";
import { BlockFrame, ROW, StateDot, type BlockProps } from "./frame";

const SHOWN = 5;

/** The latest runs of the task, or of the task a file's place belongs to when the recipe names one. */
export function RunsBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { agent } = usePanelContext();
  const host = useWindowHost();
  const timeAgo = useTimeAgo();
  const { getActorName } = useActorName();
  const issueId = useBlockIssueId(block);
  const { data = [] } = useQuery({ ...issueTasksOptions(issueId ?? ""), enabled: !!issueId });
  const runs = [...data].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, SHOWN);
  if (!issueId || runs.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.runs)} icon={Play} aside={<span className="tabular-nums">{data.length}</span>}>
      {runs.map((run) => {
        const state = run.status === "running" ? "running" : run.status === "failed" ? "failed" : run.status === "completed" ? "completed" : run.status === "cancelled" ? "cancelled" : "waiting";
        return (
          <button
            key={run.id}
            type="button"
            className={`${ROW} w-full rounded-xs text-left hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring`}
            disabled={!host}
            onClick={() => host?.open({ kind: "issue", id: issueId })}
          >
            <StateDot tone={state === "running" ? "success" : state === "failed" ? "destructive" : "muted"} />
            <span className="min-w-0 flex-1 truncate">{getActorName("agent", run.agent_id) || agent?.name}</span>
            <span className="shrink-0 text-muted-foreground">{t(($) => $.run[state])}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{timeAgo(run.completed_at ?? run.started_at ?? run.created_at)}</span>
          </button>
        );
      })}
    </BlockFrame>
  );
}

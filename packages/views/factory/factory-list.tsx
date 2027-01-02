"use client";

/** Every factory of the workspace, each with its chain of steps and what waits in it. */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Virtuoso } from "react-virtuoso";
import { factorySummariesOptions } from "@multica/core/factory/queries";
import { stepLook } from "@multica/core/factory/step-name";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueWorkflows } from "@multica/core/issue-workflows";
import { projectListOptions } from "@multica/core/projects/queries";
import type { FactoryWorkflow } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { Plus } from "@multica/ui/icons";
import { useT } from "../i18n";
import { ASIDE_KEYS } from "./model";
import { StepGlyph } from "./step-glyph";
import { projectsOf, useFactoryNames } from "./use-factory";

const CHAIN = 10;

export function FactoryList({ onOpen, onNew }: { onOpen: (workflowId: string) => void; onNew?: () => void }) {
  const { t } = useT("factory");
  const wsId = useWorkspaceId();
  const names = useFactoryNames();
  const look = (workflow: FactoryWorkflow, key: string) => stepLook(workflow, key, names.statusOf(key));
  const { workflows } = useIssueWorkflows(wsId);
  const { data: projects = [] } = useQuery(projectListOptions(wsId));
  const summaries = useQuery(factorySummariesOptions(wsId));
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLocaleLowerCase();
  const found = (workflows as FactoryWorkflow[]).filter((w) => !wanted || w.name.toLocaleLowerCase().includes(wanted));
  const numbers = new Map((summaries.data?.workflows ?? []).map((s) => [s.workflow_id, s]));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 py-3">
        <h2 className="min-w-0 flex-1 text-title-sm font-semibold">{t(($) => $.list.title)}</h2>
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t(($) => $.list.search)} aria-label={t(($) => $.list.search)} className="h-8 w-56" />
        {onNew && (
          <Button size="sm" onClick={onNew}>
            <Plus aria-hidden />
            {t(($) => $.header.new_factory)}
          </Button>
        )}
      </div>
      {found.length === 0 ? (
        <p className="py-10 text-center text-body text-muted-foreground">{t(($) => $.list.none)}</p>
      ) : (
        <Virtuoso
          className="min-h-0 flex-1"
          data={found}
          // A search can shorten the list before it is measured again.
          computeItemKey={(index, w) => w?.id ?? index}
          increaseViewportBy={200}
          // Small lists render whole, so nothing waits for a measured height.
          initialItemCount={Math.min(found.length, 12)}
          itemContent={(_, workflow) => {
            if (!workflow) return null;
            const middle = workflow.steps.filter((s) => !(ASIDE_KEYS as readonly string[]).includes(s.status_key));
            const summary = numbers.get(workflow.id);
            const used = projectsOf(workflow, projects).length;
            return (
              <div className="px-5 pb-2">
                <button
                  type="button"
                  onClick={() => onOpen(workflow.id)}
                  aria-label={t(($) => $.list.open, { name: workflow.name })}
                  className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-surface-border bg-card px-4 py-3 text-left transition-colors hover:bg-accent/50"
                >
                  <span className="flex w-56 min-w-0 items-center gap-2">
                    <span dir="auto" className="truncate text-body font-semibold" title={workflow.name}>{workflow.name}</span>
                    {workflow.is_default && <span className="shrink-0 rounded-xs bg-muted px-1.5 text-micro text-muted-foreground">{t(($) => $.list.default)}</span>}
                    {workflow.draft && <span className="shrink-0 rounded-xs bg-warning/15 px-1.5 text-micro">{t(($) => $.list.draft)}</span>}
                  </span>
                  <span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
                    {middle.slice(0, CHAIN).map((step) => (
                      <span key={step.status_key} title={look(workflow, step.status_key).name}>
                        <StepGlyph statusKey={step.status_key} status={look(workflow, step.status_key)} size="sm" />
                      </span>
                    ))}
                    {middle.length > CHAIN && <span className="text-caption text-muted-foreground">{t(($) => $.map.more_tasks, { count: middle.length - CHAIN })}</span>}
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center gap-3 text-caption text-muted-foreground tabular-nums">
                    <span>{t(($) => $.list.projects, { count: used })}</span>
                    {summary && (
                      <>
                        <span>{t(($) => $.list.open_tasks, { count: summary.open })}</span>
                        {summary.waits > 0 && <span className="text-warning">{t(($) => $.list.waiting, { count: summary.waits })}</span>}
                        {summary.failed > 0 && <span className="text-destructive">{t(($) => $.list.failed, { count: summary.failed })}</span>}
                      </>
                    )}
                  </span>
                </button>
              </div>
            );
          }}
        />
      )}
    </div>
  );
}

"use client";

/**
 * The Pipeline and the Inbox on synthetic data, at the size the frame gives
 * them, for looking at them without a server: `apps/desktop/test/pages-harness`.
 */

import { useState, type ReactNode } from "react";
import type { SupportedLocale } from "@multica/core/i18n";
import { usePipelineViewStore } from "@multica/core/projects/pipeline-view-store";
import { RESOURCES } from "../locales";
import type { NavigationAdapter } from "../navigation";
import { StudioInbox } from "./inbox";
import { PipelinePage } from "./pipeline";
import { DEFAULT_TASKS, pagesAllHeld, pagesApi, pagesData, pagesDecisions, pagesTrain, spread, STUDIOS, type PagesOptions } from "./pages-fixture";
import { FixtureWorkspace } from "./task-view/fixture-workspace";

const workshop = (i: number) => ({ ...STUDIOS[i % STUDIOS.length]!, key: `salle-${i}`, name: `Salle ${i + 1}` });
const studios = (count: number) => Array.from({ length: count }, (_, i) => workshop(i));
const OPTIONS: Record<string, PagesOptions> = {
  one: { studios: studios(1), tasks: spread(6, studios(1)) },
  two: { studios: studios(2), tasks: spread(12, studios(2)) },
  seven: { studios: studios(7), tasks: spread(21, studios(7)) },
  plain: { pipeline: false, tasks: DEFAULT_TASKS.filter((task) => task.studio === 0) },
  many: { tasks: spread(2_000) },
  empty: { tasks: [] },
};

/** `children` stands for a page that lives in an app rather than in this package. */
export function PagesHarness({
  scene = "pipeline",
  locale = "en",
  width = 1440,
  height = 848,
  navigation,
  api: more,
  children,
}: {
  scene?: string;
  locale?: SupportedLocale;
  width?: number;
  height?: number;
  navigation?: NavigationAdapter;
  api?: Record<string, (...args: never[]) => unknown>;
  children?: ReactNode;
}) {
  const [api] = useState(() => {
    const data = pagesData(OPTIONS[scene]);
    usePipelineViewStore.getState().setLayout("project-1", scene === "columns" ? "columns" : "tracks");
    const runs = data.issues
      .filter((issue) => issue.assignee_type === "agent")
      .map((issue) => ({ id: `run-${issue.id}`, issue_id: issue.id, agent_id: issue.assignee_id, status: "running", started_at: issue.updated_at, created_at: issue.updated_at }));
    return pagesApi(data, { listTimeline: pagesAllHeld, ...more }, { runs: runs as never, ...(scene === "inbox" ? pagesDecisions(data) : {}) }).api;
  });
  const [planHost] = useState(() => ({ train: pagesTrain() }));
  return (
    <FixtureWorkspace api={api} planHost={planHost} locale={locale} resources={{ [locale]: RESOURCES[locale] }} navigation={navigation}>
      <div className="flex overflow-hidden bg-background text-body text-foreground" style={{ width, height }}>
        {children ?? (scene.startsWith("inbox") ? <StudioInbox inbox={null} /> : <PipelinePage projectId="project-1" />)}
      </div>
    </FixtureWorkspace>
  );
}

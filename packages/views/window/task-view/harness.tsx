"use client";

/**
 * The centre of a studio on synthetic data, at the size the frame gives it.
 * For looking at it without a server: `apps/desktop/test/task-view-harness`.
 */

import { useState } from "react";
import type { SupportedLocale } from "@multica/core/i18n";
import { Link2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { RESOURCES } from "../../locales";
import type { IssueCode } from "../../platform/issue-code";
import type { PlanHost } from "../../projects/components/plan/plan-host";
import { FixtureWorkspace, NO_CODE_HOST } from "./fixture-workspace";
import { fixtureApi, fixtureData, type FixtureOptions } from "./fixtures";
import { TaskCentre } from "./task-view";

interface Scene {
  options: FixtureOptions;
  sheet?: boolean;
  look?: string;
}

const SCENES: Record<string, Scene> = {
  changes: { options: { status: "in_progress", verdicts: false, pull: null } },
  criteria: { options: { status: "prove" } },
  preview: { options: { status: "try", running: false } },
  review: { options: { status: "in_review", running: false } },
  release: { options: { status: "ship", running: false } },
  sheet: { options: { status: "in_progress" }, sheet: true },
  document: { options: { status: "shape", running: false, pull: null } },
  past: { options: { status: "in_review", running: false }, look: "prove" },
  automation: {
    options: {
      status: "in_review",
      running: false,
      verdicts: false,
      title: "Update a vulnerable library",
      description: "A library of the app has a known flaw. The next version corrects it.",
      foundBy: "Security watch",
      foundSeverity: "high",
    },
  },
  guest: { options: { status: "in_review", role: "guest" } },
  empty: { options: { status: "try", environments: false, running: false } },
};

const ICON = <Link2 className="size-3.5" />;

const HOST: IssueCode = {
  ...NO_CODE_HOST,
  // Stands for the desktop app's chips, which need its Linear and GitHub bridge.
  TicketChips: () => (
    <div className="flex gap-1.5">
      <Button variant="outline" size="xs" className="h-7">
        <span className="font-medium">ABC-212</span>
        <span className="text-muted-foreground">In progress</span>
      </Button>
      <Button variant="outline" size="xs" className="h-7 border-dashed">
        {ICON}
        Link a ticket
      </Button>
    </div>
  ),
  // Stands for the desktop app's web view.
  Page: () => (
    <div className="flex h-full w-full flex-col gap-2 bg-muted p-4">
      <div className="h-6 w-56 rounded-md bg-background" />
      <div className="flex-1 rounded-md bg-background p-4">
        <div className="mb-3 h-4 w-72 rounded-sm bg-muted" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="mb-2 h-6 rounded-sm bg-muted" />
        ))}
      </div>
    </div>
  ),
};

const DAY = 24 * 60 * 60_000;
const PLAN_HOST: PlanHost = {
  readBranches: async () => ({
    here: true,
    offline: null,
    readAt: Date.now(),
    branches: [
      { name: "dev", commit: "1".repeat(40), at: Date.now() - 3600_000, behind: null },
      {
        name: "staging",
        commit: "2".repeat(40),
        at: Date.now() - DAY,
        behind: { pulls: [], others: 0 },
      },
      {
        name: "main",
        commit: "3".repeat(40),
        at: Date.now() - 6 * DAY,
        behind: {
          pulls: [
            { number: 301, title: "Correct an order in one move" },
            { number: 305, title: "Deposit on a quote" },
            { number: 309, title: "Pictures kept while offline" },
            { number: 312, title: "Sort the schedule" },
          ],
          others: 0,
        },
      },
    ],
  }),
};

export function TaskViewHarness({
  scene = "changes",
  locale = "en",
  width = 992,
  height = 679,
}: {
  scene?: string;
  locale?: SupportedLocale;
  width?: number;
  height?: number;
}) {
  const chosen = SCENES[scene] ?? SCENES.changes!;
  const [api] = useState(() => fixtureApi(fixtureData(chosen.options)));
  const [sheet, setSheet] = useState(!!chosen.sheet);
  const [looked, setLooked] = useState<string | null>(chosen.look ?? null);
  return (
    <FixtureWorkspace api={api} locale={locale} resources={{ [locale]: RESOURCES[locale] }} host={HOST} planHost={PLAN_HOST}>
      <div className="overflow-hidden bg-background text-body text-foreground" style={{ width, height }}>
        <TaskCentre issueId="issue-1" lookedAt={looked} onLook={setLooked} sheet={sheet} onSheetChange={setSheet} />
      </div>
    </FixtureWorkspace>
  );
}

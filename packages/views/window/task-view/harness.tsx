"use client";

/**
 * The centre of a studio on synthetic data, at the size the frame gives it.
 * For looking at it without a server: `apps/desktop/test/task-view-harness`.
 */

import { useState } from "react";
import { useDossierFocus } from "@multica/core/dossier/focus-store";
import type { SupportedLocale } from "@multica/core/i18n";
import { Link2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { RESOURCES } from "../../locales";
import type { IssueCode } from "../../platform/issue-code";
import type { PlanHost } from "../../projects/components/plan/plan-host";
import { FixtureWorkspace, NO_CODE_HOST } from "./fixture-workspace";
import {
  DOSSIER_AUDIT,
  DOSSIER_BEGUN,
  DOSSIER_CONTESTED,
  DOSSIER_EMPTY,
  DOSSIER_READY,
  dossierOptions,
  dossierServer,
  branchingDiagram,
  longDossier,
  manyPoints,
} from "../../dossier/fixtures";
import { FactoryPage } from "../../factory/factory-page";
import { PassOnButton } from "../../dossier/pass-on";
import { StudioStart } from "../../dossier/studio-start";
import { fixtureApi, fixtureData, type FixtureOptions } from "./fixtures";
import { TaskCentre } from "./task-view";

interface Scene {
  options: FixtureOptions;
  sheet?: boolean;
  look?: string;
  /** The start of a task in place of the centre; a key opens one starting point. */
  start?: string | true;
  /** The section being talked about. */
  talk?: string;
  /** The studio's map in place of the centre. */
  map?: boolean;
  /** The decision, as the chat and the frame's header open it. */
  pass?: boolean;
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
    },
  },
  guest: { options: { status: "in_review", role: "guest" } },
  empty: { options: { status: "try", environments: false, running: false } },
  map: {
    options: dossierOptions(DOSSIER_EMPTY, {
      steps: [
        { key: "todo", name: "Received", icon: "inbox", category: "unstarted" },
        { key: "read", name: "Read up" },
        { key: "talk", name: "Talk it over", view: "dossier", back: "read" },
        { key: "weigh", name: "Weigh" },
        { key: "done", name: "Decided", category: "done" },
        { key: "cancelled", name: "Dropped", category: "closed" },
      ],
    }),
    map: true,
  },
  start: { options: dossierOptions(DOSSIER_EMPTY), start: true },
  "start-fields": { options: dossierOptions(DOSSIER_EMPTY), start: "fault" },
  "start-audit": { options: dossierOptions(DOSSIER_EMPTY), start: "look-over" },
  "start-plain": { options: dossierOptions(DOSSIER_EMPTY, { startingPoints: [] }), start: true },
  "start-many": { options: dossierOptions(DOSSIER_EMPTY, { startingPoints: manyPoints(20) }), start: true },
  dossier: { options: dossierOptions(DOSSIER_BEGUN, { metadata: { dossier_start: "request" } }) },
  "dossier-contested": { options: dossierOptions(DOSSIER_CONTESTED, { metadata: { dossier_start: "request" } }), talk: "pitch" },
  "dossier-empty": { options: dossierOptions(DOSSIER_EMPTY, { metadata: { dossier_start: "request" } }) },
  "dossier-ready": { options: dossierOptions(DOSSIER_READY, { metadata: { dossier_start: "request" } }) },
  "dossier-long": { options: dossierOptions(longDossier(30)) },
  "dossier-diagram": { options: dossierOptions(branchingDiagram(30)) },
  "dossier-guest": { options: dossierOptions(DOSSIER_READY, { metadata: { dossier_start: "request" }, role: "guest" }) },
  pass: { options: dossierOptions(DOSSIER_READY, { metadata: { dossier_start: "request" } }), pass: true },
  audit: { options: dossierOptions(DOSSIER_AUDIT, { metadata: { dossier_start: "look-over" }, title: "Look the whole shop over" }) },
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
  const [{ api, workflowId, projectId }] = useState(() => {
    const data = fixtureData(chosen.options);
    const dossier: Record<string, (...args: never[]) => unknown> = chosen.options.startingPoints ? dossierServer(data).calls : {};
    const map: Record<string, (...args: never[]) => unknown> = chosen.map
      ? {
          getFactoryLive: () => ({ supported: true, workflow_id: data.project.workflow_id, steps: [], lost: 0, days: 30, generated_at: new Date().toISOString() }),
          getFactorySummaries: () => ({ supported: true, workflows: [] }),
          listFactoryTasks: () => ({ supported: true, tasks: [], total: 0, next_cursor: null }),
          getIssueViewPreference: () => ({ prefs: { hidden: [], order: [] } }),
        }
      : {};
    return { api: fixtureApi(data, { ...dossier, ...map }), workflowId: data.project.workflow_id, projectId: data.project.id };
  });
  useState(() => useDossierFocus.getState().pick("issue-1", chosen.talk ?? null));
  const [sheet, setSheet] = useState(!!chosen.sheet);
  const [looked, setLooked] = useState<string | null>(chosen.look ?? null);
  return (
    <FixtureWorkspace api={api} locale={locale} resources={{ [locale]: RESOURCES[locale] }} host={HOST} planHost={PLAN_HOST}>
      <div className="overflow-hidden bg-background text-body text-foreground" style={{ width, height }}>
        {chosen.map ? (
          <FactoryPage projectId={projectId} />
        ) : chosen.start ? (
          <StudioStart workflowId={workflowId} startKey={chosen.start === true ? null : chosen.start} onCreated={() => {}} />
        ) : (
          <TaskCentre issueId="issue-1" lookedAt={looked} onLook={setLooked} sheet={sheet} onSheetChange={setSheet} />
        )}
        {chosen.pass && <PassOnButton issueId="issue-1" className="fixed end-5 top-3" />}
      </div>
    </FixtureWorkspace>
  );
}

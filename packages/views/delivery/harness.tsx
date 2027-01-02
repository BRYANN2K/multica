"use client";

/**
 * Versions and passing a task on, on synthetic data. For looking at them
 * without a server: `apps/desktop/test/delivery-harness`.
 */

import { useState, type ReactNode } from "react";
import { NO_ISSUE_VERSION, setDeliveryClient } from "@multica/core/delivery/client";
import type { SupportedLocale } from "@multica/core/i18n";
import type { FactoryWorkflow } from "@multica/core/types";
import { RESOURCES } from "../locales";
import { ModalRegistry } from "../modals/registry";
import { FixtureWorkspace } from "../window/task-view/fixture-workspace";
import { fixtureApi, fixtureData, type FixtureOptions, type FixtureStep } from "../window/task-view/fixtures";
import { TaskCentre } from "../window/task-view/task-view";
import { fixtureClient, link, linkIssue, repository, ROADS, version, versions } from "./fixtures";
import { openAskBack, openPassTask, openPrepareVersion, openRoads } from "./open";
import { PrepareVersionButton, VersionFacts } from "./version/version-facts";

const noop = () => {};
const RELEASE: FixtureStep[] = [
  { key: "kit", name: "Pack" },
  { key: "ship", name: "Send out", icon: "rocket", view: "release", mine: true, back: "kit" },
  { key: "watch", name: "Watch" },
];
const release: FixtureOptions = { steps: RELEASE, status: "ship", running: false, pull: null, title: "Version of January 2", description: "A confirmed order now offers what comes next, and a quote can ask for a deposit." };
const centre = (sheet = false) => <TaskCentre issueId="issue-1" lookedAt={null} onLook={noop} sheet={sheet} onSheetChange={noop} />;

interface Scene {
  options?: FixtureOptions;
  body: (workflows: FactoryWorkflow[]) => ReactNode;
  open?: () => void;
  tasks?: number;
}

function Facts({ id, workflows }: { id: string; workflows: FactoryWorkflow[] }) {
  return (
    <div className="flex flex-col gap-3 p-3">
      <div className="flex h-9 justify-end">
        <PrepareVersionButton projectId="project-1" workflowId={id} />
      </div>
      <VersionFacts projectId="project-1" workflow={workflows.find((w) => w.id === id)!} />
    </div>
  );
}

const SCENES: Record<string, Scene> = {
  version: { options: release, body: () => centre() },
  prepare: { body: (w) => <Facts id="wf-st-d" workflows={w} />, open: () => openPrepareVersion("project-1") },
  nothing: { body: (w) => <Facts id="wf-st-d" workflows={w} />, open: () => openPrepareVersion("project-1"), tasks: 0 },
  many: { body: (w) => <Facts id="wf-st-d" workflows={w} />, open: () => openPrepareVersion("project-1"), tasks: 60 },
  roads: { body: (w) => <Facts id="wf-st-d" workflows={w} />, open: () => openRoads("project-1") },
  road: { body: (w) => <Facts id="wf-st-d" workflows={w} /> },
  ahead: { body: (w) => <Facts id="wf-st-c" workflows={w} /> },
  pass: { body: () => centre(), open: () => openPassTask("issue-1") },
  ask: { body: () => centre(), open: () => openAskBack("issue-1") },
  sheet: { options: { status: "in_progress" }, body: () => centre(true) },
  try: { options: { steps: [{ key: "make", name: "Make" }, { key: "try", name: "Try it", icon: "box", view: "preview", mine: true, back: "make" }, { key: "read", name: "Read over" }], status: "try", running: false }, body: () => centre() },
};

export function DeliveryHarness({ scene = "version", locale = "en", width = 992, height = 679 }: { scene?: string; locale?: SupportedLocale; width?: number; height?: number }) {
  const chosen = SCENES[scene] ?? SCENES.version!;
  const [{ api, workflows }] = useState(() => {
    const data = fixtureData(chosen.options);
    const before = linkIssue(40, { title: "The idea behind it", workflow_id: "wf-st-a" });
    setDeliveryClient(
      fixtureClient({
        readVersions: async () => versions({ repositories: [repository(chosen.tasks ?? 6)] }),
        readIssueVersion: async () => ({ ...NO_ISSUE_VERSION, supported: true, version: scene === "version" ? version() : null }),
        readLinks: async () => ({
          supported: true,
          came_from: [link()],
          came_out: [],
          path: [
            { ...before, relation: "before", kind: "passed" },
            { ...linkIssue(74, { id: "issue-1" }), relation: "self" },
          ],
        }),
      }),
    );
    const risky = { verdicts: { total: 4, pass: 3, fail: 1 }, pull_requests: null, question: null, hold: null };
    const calm = { verdicts: { total: 3, pass: 3, fail: 0 }, pull_requests: null, question: null, hold: null };
    const api = fixtureApi(data, {
      getIssueCardFacts: ((_: string, ids: string[]) => ({ supported: true, facts: ids.map((id) => ({ issue_id: id, ...(id === "linked-2" ? risky : calm) })) })) as never,
      listProjectResources: () => ({ resources: [{ id: "res-1", project_id: "project-1", workspace_id: "ws-fixture", resource_type: "github_repo", resource_ref: { url: "https://github.com/example/shop", release_roads: ROADS } }], total: 1 }),
    });
    chosen.open?.();
    return { api, workflows: data.workflows as unknown as FactoryWorkflow[] };
  });
  return (
    <FixtureWorkspace api={api} locale={locale} resources={{ [locale]: RESOURCES[locale] }} planHost={{ listBranches: async () => ["online", "trial", "work"] }}>
      <div className="flex flex-col overflow-hidden bg-background text-body text-foreground" style={{ width, height }}>
        {chosen.body(workflows)}
      </div>
      <ModalRegistry />
    </FixtureWorkspace>
  );
}

"use client";

/**
 * The step bar, the trail and the strip on synthetic data, at the place the
 * frame gives them. For looking at them without a server:
 * `apps/desktop/test/task-frame-harness`.
 */

import { NO_LINKS } from "@multica/core/delivery/client";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setApiInstance } from "@multica/core/api";
import { createAuthStore, registerAuthStore } from "@multica/core/auth";
import { taskSteps, type TaskStepsInput } from "@multica/core/factory/task-steps";
import { I18nProvider } from "@multica/core/i18n/react";
import type { SupportedLocale } from "@multica/core/i18n";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { workspaceKeys } from "@multica/core/workspace/queries";
import { RESOURCES } from "../../locales";
import { StepBarView, type FrameHolder, type StepBarStep } from "./step-bar";
import { TaskStripView, type StripTask } from "./task-strip";
import { TrailView, type TrailStudio } from "./trail";

const WS = "ws-harness";
const AGENTS = ["Ada", "Blue", "Cyra", "Dune"].map((name, i) => ({
  id: `agent-${i + 1}`,
  name,
  workspace_id: WS,
  avatar_url: null,
  archived_at: null,
  runtime_id: "",
}));
const agent = (n: number): FrameHolder => ({ actor: { type: "agent", id: `agent-${n}` }, name: AGENTS[n - 1]!.name });
const YOU: FrameHolder = { you: true, name: "you" };

const STUDIOS = [
  { name: "Explore", icon: "compass", color: "#a855f7" },
  { name: "Compose", icon: "feather", color: "#ec4899" },
  { name: "Assemble", icon: "puzzle", color: "#3b82f6" },
  { name: "Deliver", icon: "truck", color: "#22c55e" },
];

/** [name, icon] of each step of a studio: 6, 7, 12 and 20 in `long`. */
const STEPS: readonly (readonly [string, string])[][] = [
  [["Collect", "ear"], ["Sort", "list-filter"], ["Compare", "scale"], ["Sketch", "feather"], ["Weigh", "gauge"], ["Choose", "target"]],
  [["Gather", "layers"], ["Variants", "repeat"], ["Arrange", "puzzle"], ["Read through", "eye"], ["Second look", "scan-line"], ["Write up", "book-open-text"], ["Pass on", "mail"]],
  [["Plan", "map"], ["Agree", "stamp"], ["Assemble", "wrench"], ["Try once", "flask-conical"], ["Measure", "gauge"], ["Harden", "shield-check"], ["Shake", "bug"], ["Confirm", "check"], ["Approve", "eye"], ["Stage", "package"], ["Watch", "radio-tower"], ["Note down", "feather"]],
  [["Announce", "megaphone"], ["Send out", "rocket"], ["Listen", "ear"], ["Fall back", "anchor"], ["Wait", "timer"], ["Sum up", "sparkles"]],
];

interface Scene {
  studio: number;
  identifier: string;
  title: string;
  /** Index of the step the task is on. */
  at: number;
  holder: FrameHolder | null;
  skip?: number[];
  optional?: number[];
  returns?: Record<number, number>;
  now?: Partial<Pick<TaskStepsInput, "waiting" | "held" | "blocked" | "failed">>;
  look?: number;
}

export const SCENES: Record<string, Scene> = {
  explore: { studio: 0, identifier: "EX-190", title: "Sample task about blue lanterns", at: 2, holder: agent(1), optional: [4] },
  compose: { studio: 1, identifier: "EX-179", title: "Sample task about paper kites", at: 2, holder: agent(1), skip: [1] },
  assemble: { studio: 2, identifier: "EX-174", title: "Sample task about a wooden bridge", at: 2, holder: agent(2), skip: [1] },
  measure: { studio: 2, identifier: "EX-173", title: "Sample task being measured", at: 4, holder: agent(3), skip: [1] },
  shake: { studio: 2, identifier: "EX-175", title: "Sample task being shaken", at: 6, holder: agent(3), skip: [1] },
  watch: { studio: 2, identifier: "EX-170", title: "Sample task under watch", at: 10, holder: agent(3), skip: [1] },
  approve: { studio: 2, identifier: "EX-172", title: "Sample task that waits for a person", at: 8, holder: YOU, skip: [1], now: { waiting: true } },
  look: { studio: 2, identifier: "EX-172", title: "Sample task, looking back at its start", at: 8, holder: YOU, skip: [1], now: { waiting: true }, look: 0 },
  deliver: { studio: 3, identifier: "EX-198", title: "Sample task about a parcel of seeds", at: 1, holder: YOU, optional: [3], now: { waiting: true } },
  returned: { studio: 2, identifier: "EX-160", title: "Sample task sent back twice", at: 2, holder: agent(3), returns: { 2: 2 } },
  held: { studio: 2, identifier: "EX-161", title: "Sample task held after its returns", at: 4, holder: YOU, returns: { 4: 3 }, now: { held: true, waiting: true }, optional: [1] },
  blocked: { studio: 2, identifier: "EX-162", title: "Sample task waiting on another", at: 5, holder: agent(4), skip: [1], now: { blocked: true } },
  failed: { studio: 2, identifier: "EX-163", title: "Sample task whose run failed", at: 6, holder: agent(4), skip: [1], now: { failed: true } },
};

function barSteps(scene: Scene): StepBarStep[] {
  const defs = STEPS[scene.studio]!;
  const keys = defs.map(([name]) => name);
  const skipped = new Set(scene.skip?.map((i) => keys[i]!));
  const optional = new Set(scene.optional?.map((i) => keys[i]!));
  return taskSteps({
    steps: keys.map((key) => ({
      status_key: key,
      handler: { type: "none" },
      instructions: "",
      lane_keys: skipped.has(key) ? ["other"] : [],
    })),
    lanes: [{ key: "own", name: "Own" }, { key: "other", name: "Other" }],
    status: keys[scene.at]!,
    laneKey: "own",
    history: {
      visited: new Set(keys.filter((key, i) => i <= scene.at && !optional.has(key) && !skipped.has(key))),
      returns: new Map(Object.entries(scene.returns ?? {}).map(([i, n]) => [keys[Number(i)]!, n])),
    },
    ...scene.now,
  }).map((step, i) => ({
    ...step,
    // An optional step ahead: the way jumps over it.
    state: optional.has(step.key) && !step.current ? "optional" : step.state,
    name: step.key,
    category: "started",
    icon: defs[i]![1],
    holder: step.current ? scene.holder : agent((i % 4) + 1),
  }));
}

const TITLES = [
  "Count the lanterns in the shed",
  "Sample task about a wooden bridge",
  "Repaint two garden benches",
  "Lend the ladder to the neighbours",
  "List what grows along the fence",
  "Mend the kite before the weekend",
  "Sample task that waits for a person",
  "Sort the seeds by sowing month",
  "Water the plants while away",
  "Label every drawer of the workshop",
];
/** [step index, holder] per clip, by studio. */
const CLIPS: [number, FrameHolder | null][][] = [
  [[0, agent(1)], [2, agent(1)]],
  [[0, agent(1)], [2, agent(1)], [6, YOU]],
  [[0, agent(1)], [2, agent(2)], [4, agent(3)], [5, agent(3)], [5, agent(3)], [6, agent(4)], [8, YOU], [9, YOU], [9, YOU], [10, agent(3)]],
  [[1, YOU], [4, null]],
];

/** The strip of one studio; `count` repeats its clips to fill a long one. */
export function stripTasks(studio: number, count?: number): StripTask[] {
  const clips = CLIPS[studio]!;
  return Array.from({ length: count ?? clips.length }, (_, i) => {
    const [step, holder] = clips[i % clips.length]!;
    return {
      id: `task-${studio}-${i}`,
      identifier: `EX-${(count ? 200 : 180) + i}`,
      title: TITLES[i % TITLES.length]!,
      step: count ? Math.floor((i / count) * STEPS[studio]!.length) : step,
      stepName: STEPS[studio]![count ? Math.floor((i / count) * STEPS[studio]!.length) : step]![0],
      holder,
      failed: false,
      working: false,
    };
  });
}

function trail(studio: number): TrailStudio[] {
  return STUDIOS.map((s, i) => ({
    key: s.name,
    workflowId: s.name,
    name: s.name,
    category: "started",
    icon: s.icon,
    color: s.color,
    state: i < studio ? "passed" : i === studio ? "current" : "upcoming",
    from: i === 0 && studio > 0 ? { id: "linked", identifier: "EX-101", title: "Sample task it came from" } : null,
  }));
}

function client(): QueryClient {
  // Nothing is asked of a server: what the lights read is seeded below.
  const api = new Proxy({}, { get: (_, method) => async () => (method === "getIssueHandoffs" ? NO_LINKS : []) }) as never;
  setApiInstance(api);
  registerAuthStore(createAuthStore({ api, storage: { getItem: () => null, setItem() {}, removeItem() {} } }));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, refetchOnMount: false } } });
  qc.setQueryData(workspaceKeys.list(), [{ id: WS, slug: "example", name: "Example" }]);
  qc.setQueryData(workspaceKeys.agents(WS), AGENTS);
  qc.setQueryData(workspaceKeys.agentNames(WS), []);
  qc.setQueryData(workspaceKeys.members(WS), []);
  qc.setQueryData(workspaceKeys.squads(WS), []);
  return qc;
}

function Frame({ scene, count }: { scene: Scene; count?: number }) {
  const tasks = stripTasks(scene.studio, count);
  const own = tasks.findIndex((task) => task.step === scene.at);
  const [selected, setSelected] = useState(tasks[count ? 40 : Math.max(0, own)]!.id);
  const [looked, setLooked] = useState<string | null>(
    scene.look === undefined ? null : STEPS[scene.studio]![scene.look]![0],
  );
  const color = STUDIOS[scene.studio]!.color;
  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-background text-body text-foreground">
      {/* The top bar's room. */}
      <div className="h-[53px] shrink-0 border-b border-border" />
      <div className="flex h-[46px] shrink-0 items-center gap-2 px-4">
        <span className="font-mono text-caption text-muted-foreground">{scene.identifier}</span>
        <b className="truncate font-semibold">{scene.title}</b>
        <TrailView studios={trail(scene.studio)} onOpen={() => {}} className="ml-0.5" />
      </div>
      <StepBarView identifier={scene.identifier} steps={barSteps(scene)} lookedAt={looked} onLook={setLooked} color={color} />
      <div className="min-h-0 flex-1" />
      <TaskStripView
        studio={STUDIOS[scene.studio]!.name}
        tasks={tasks}
        stepCount={STEPS[scene.studio]!.length}
        selectedId={selected}
        onSelect={setSelected}
        onReselect={() => {}}
        color={color}
      />
    </div>
  );
}

export function TaskFrameHarness({
  scene = "assemble",
  locale = "en",
  count,
}: {
  scene?: string;
  locale?: SupportedLocale;
  /** Fills the strip with this many tasks. */
  count?: number;
}) {
  const [qc] = useState(client);
  return (
    <I18nProvider locale={locale} resources={{ [locale]: RESOURCES[locale] }}>
      <QueryClientProvider client={qc}>
        <WorkspaceSlugProvider slug="example">
          <Frame scene={SCENES[scene] ?? SCENES.assemble!} count={count} />
        </WorkspaceSlugProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}

"use client";

/**
 * The automations page on synthetic data, at the size the frame gives it.
 * For looking at it without a server: `apps/desktop/test/automations-harness`.
 */

import { useState } from "react";
import type { SupportedLocale } from "@multica/core/i18n";
import { RESOURCES } from "../../locales";
import { FixtureWorkspace } from "../task-view/fixture-workspace";
import { automationApi, automationFixture, clock, run, type AutomationFixtureOptions } from "./fixtures";
import { AutomationsPage } from "./automations-page";

const STEPS = [
  { key: "agree", name: "Agree the work", icon: "feather" },
  { key: "in_progress", name: "Assemble", icon: "hammer" },
  { key: "smoke", name: "First look", icon: "flask" },
  { key: "prove", name: "Prove", icon: "list-checks" },
  { key: "guard", name: "Guard", icon: "shield" },
  { key: "sign", name: "Sign off", icon: "check" },
  { key: "in_review", name: "Read over", icon: "eye" },
  { key: "learn", name: "Look back", icon: "history" },
];
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

const FULL: AutomationFixtureOptions = {
  steps: STEPS,
  studios: [
    { key: "st-c", name: "Assemble", icon: "puzzle", color: "#3b82f6", steps: STEPS },
    { key: "st-d", name: "Deliver", icon: "truck", color: "#22c55e", steps: [{ key: "pack", name: "Pack" }] },
  ],
  agentNames: ["Ada", "Blue", "Cleo", "Dot"],
  lanes: [
    { key: "quick", name: "Quick", skip: ["smoke", "prove", "guard", "sign", "in_review", "learn"] },
    { key: "usual", name: "Usual" },
    { key: "careful", name: "Careful" },
    { key: "upkeep", name: "Upkeep", rule: "When more than versions must change, the task takes the careful lane and asks you before any code." },
  ],
  holders: { in_review: "person", smoke: 3, prove: 3, guard: 3, sign: 1, learn: 1 },
  policy: { lane_key: "upkeep" },
  automations: [
    { title: "Security watch", assignee_id: "agent-3", quiet_hours: { enabled: true, start: "22:00", end: "06:00", timezone: tz }, description: "Look for known flaws in the dependencies, forgotten secrets and access that is too wide." },
    { title: "Sort new reports", assignee_id: "agent-1", trigger_kinds: ["webhook"], schedules: [], next_run_at: null },
    { title: "Full check of the branch", assignee_id: "agent-3", schedules: [{ cron_expression: "0 6 * * 1", timezone: tz }] },
    { title: "Drift from the design system", assignee_id: "agent-4", schedules: [{ cron_expression: "0 14 * * 5", timezone: tz }] },
    { title: "Review of the releases", assignee_id: "agent-1", status: "paused", schedules: [{ cron_expression: "0 9 1 * *", timezone: tz }] },
  ],
  triggers: [{ kind: "schedule", cron_expression: "0 6 * * *", timezone: tz, next_run_at: clock(1, 6, 0) }],
  runs_of: {
    "auto-1": [
      run({
        triggered_at: clock(0, 6, 2),
        headline: "214 packages read, 1 serious flaw",
        findings: { reported: 1, opened: 1, added: 0, over_cap: [], problem: "" },
        tasks: [{ issue_id: "issue-1", identifier: "ABC-96", title: "Update a vulnerable library", status: "in_review", outcome: "opened", severity: "high" }],
      }),
      run({}),
      run({ triggered_at: clock(-2, 6, 1), status: "failed", failure_reason: "The machine went offline", findings: null }),
      run({
        triggered_at: clock(-3, 6, 1),
        headline: "5 packages are behind",
        findings: {
          reported: 5,
          opened: 3,
          added: 0,
          problem: "",
          over_cap: [
            { key: "a", title: "A date library is two versions behind", severity: "medium" },
            { key: "b", title: "A test helper is no longer used", severity: "low" },
          ],
        },
        tasks: [1, 2, 3].map((n) => ({ issue_id: `child-${n}`, identifier: `ABC-${80 + n}`, title: `Package ${n}`, status: "learn", outcome: "opened", severity: "medium" })),
      }),
    ],
    "auto-2": [run({})],
    "auto-3": [run({})],
    "auto-4": [run({})],
  },
};

const SCENES: Record<string, AutomationFixtureOptions> = {
  full: FULL,
  draft: {
    ...FULL,
    automations: [
      { title: "Documentation that no longer matches", status: "paused", pause_reason: "draft", next_run_at: null, description: "Compare the documentation with the code and report what is out of date." },
      ...FULL.automations!,
    ],
    runs_of: { "auto-1": [run({ draft: true, source: "manual", findings: null, headline: "Every Friday at 18:00, in the usual lane" })] },
  },
  refused: { ...FULL, policy: { lane_key: "quick" } },
  empty: { automations: [] },
};

export function AutomationsHarness({
  scene = "full",
  locale = "en",
  width = 1440,
  height = 848,
}: {
  scene?: string;
  locale?: SupportedLocale;
  width?: number;
  height?: number;
}) {
  const [api] = useState(() => automationApi(automationFixture(SCENES[scene] ?? FULL)));
  return (
    <FixtureWorkspace api={api} locale={locale} resources={{ [locale]: RESOURCES[locale] }}>
      <div className="flex overflow-hidden bg-background text-body text-foreground" style={{ width, height }}>
        <AutomationsPage projectId="project-1" />
      </div>
    </FixtureWorkspace>
  );
}

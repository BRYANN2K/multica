// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { IssueVerdict } from "@multica/core/types";
import { issueTimelineIndex } from "../issues/components/issue-timeline-index";
import { workflowHistory } from "../issues/utils/workflow-history";
import { activity, at, comment, IDS, issue, long, run, RUNS, runId } from "./harness/fixtures";
import { layoutThread, threadRows, type ThreadRow } from "./thread-model";
import type { Scenario } from "./harness/fixtures";

const ME = { type: "member", id: IDS.me };
const NOVA = { type: "agent", id: IDS.nova };
const ATLAS = { type: "agent", id: IDS.atlas };

function build(parts: Pick<Scenario, "timeline" | "tasks"> & { verdicts?: IssueVerdict[]; status?: string }) {
  const task = issue({ status: parts.status ?? "implement" });
  const index = issueTimelineIndex(parts.timeline, parts.tasks, null);
  const visits = workflowHistory({ issue: task, timeline: parts.timeline, tasks: parts.tasks }, Date.parse(at(9999))).visits;
  return layoutThread(index, visits, task.status, parts.verdicts);
}
const rows = (layout: ReturnType<typeof build>, open: string[] = [], threads: string[] = []) =>
  threadRows(layout, (step) => open.includes(step.statusKey), new Set(threads));
const label = (row: ThreadRow) =>
  row.kind === "comment" ? `${row.entry.id}${row.run ? "+run" : ""}`
    : row.kind === "run" ? `run:${row.run.task.agent_id === IDS.nova ? "nova" : "other"}`
      : row.kind === "step" || row.kind === "now" ? `${row.kind}:${row.step.statusKey}`
        : row.kind;

const history = [
  activity("act-created", "created", at(0), {}),
  activity("act-1", "status_changed", at(1), { from: "todo", to: "contract" }),
  activity("act-2", "status_changed", at(10), { from: "contract", to: "implement" }),
];

const verdict = (id: string, minutes: number, result: IssueVerdict["result"]): IssueVerdict => ({
  id, issue_id: IDS.issue, criterion: id, position: 0, result, note: "", status_key: "implement",
  author_type: "agent", author_id: IDS.vector, failures: 0, updated_at: at(minutes),
});

describe("the order of a thread", () => {
  it("reads messages, answers, runs and verdicts as they happened, what still runs last", () => {
    const layout = build({
      timeline: [
        ...history,
        comment("ask", ME, "Please build it.", at(11)),
        comment("answer", NOVA, "Built.", at(15), { source_task_id: RUNS.impl }),
        comment("later", ME, "One more thing.", at(25)),
        comment("second", NOVA, "And the second part.", at(16), { source_task_id: RUNS.impl }),
      ],
      tasks: [
        run(RUNS.impl, IDS.nova, { created_at: at(11), completed_at: at(16) }),
        run(RUNS.implement, IDS.nova, { status: "running", created_at: at(20), completed_at: null }),
        run(runId(9), IDS.vector, { status: "failed", created_at: at(17), completed_at: at(18), error: "boom" }),
      ],
      verdicts: [verdict("AC-1", 22, "pass"), verdict("AC-2", 23, "fail")],
    });
    // The run's steps sit above its first answer; the live run closes the thread.
    // Nothing was said and nobody held the steps before, so they draw nothing.
    expect(rows(layout).map(label)).toEqual([
      "now:implement", "ask", "answer+run", "second", "run:other", "verdicts", "later", "run:nova",
    ]);
  });

  it("leaves the platform's failure notice to the run's own block", () => {
    const layout = build({
      timeline: [...history, comment("notice", NOVA, "exit 1", at(12), { source_task_id: RUNS.impl, comment_type: "system" })],
      tasks: [run(RUNS.impl, IDS.nova, { status: "failed", created_at: at(11), completed_at: at(12), error: "exit 1" })],
    });
    expect(rows(layout).map(label)).toEqual(["now:implement", "run:nova"]);
  });

  it("keeps an agent's last words, its time and its name in the step it worked in, though it moved the task first", () => {
    const layout = build({
      status: "code_review",
      timeline: [
        ...history,
        comment("contract-done", ATLAS, "The contract is ready.", at(10), { source_task_id: RUNS.contract }),
        activity("act-3", "status_changed", at(20), { from: "implement", to: "code_review" }),
        comment("built", NOVA, "Built.", at(20, 1), { source_task_id: RUNS.impl }),
      ],
      tasks: [
        run(RUNS.contract, IDS.atlas, { created_at: at(2), completed_at: at(10) }),
        run(RUNS.impl, IDS.nova, { created_at: at(11), completed_at: at(20, 1) }),
      ],
    });
    // The newest words stay in sight: they are what the step in hand is decided on.
    expect(rows(layout, ["contract"]).map(label)).toEqual(["step:contract", "contract-done+run", "step:implement", "now:code_review", "built+run"]);
    const [contract, implement] = layout.steps.filter(({ step }) => ["contract", "implement"].includes(step.statusKey));
    expect(contract!.step).toMatchObject({ owner: { id: IDS.atlas }, durationMs: 8 * 60_000 });
    expect(implement!.step).toMatchObject({ owner: { id: IDS.nova }, durationMs: 9 * 60_000 + 1000 });
  });

  it("leaves out runs that said nothing, but for the one the thread stands on", () => {
    const silent = (n: number, minute: number) => run(runId(n), IDS.nova, { created_at: at(minute), completed_at: at(minute + 1) });
    const before = build({ timeline: [...history, comment("said", NOVA, "Done.", at(30))], tasks: [silent(21, 3), silent(22, 12), silent(23, 14)] });
    expect(rows(before, ["contract"]).map(label)).toEqual(["step:contract", "empty", "now:implement", "said"]);
    const last = build({ timeline: history, tasks: [silent(21, 11), silent(22, 13)] });
    expect(rows(last).map(label)).toEqual(["now:implement", "run:nova"]);
  });
});

describe("folding", () => {
  const timeline = [
    ...history,
    comment("early", ME, "At the contract.", at(3)),
    comment("now", ME, "At the build.", at(12)),
  ];

  it("shows a finished step as one line with who held it and how long agents worked, until opened", () => {
    const handed = timeline.map((entry) => (entry.id === "act-1" ? { ...entry, details: { ...entry.details, handoff_to_type: "agent", handoff_to_id: IDS.atlas } } : entry));
    const layout = build({ timeline: handed, tasks: [run(RUNS.impl, IDS.atlas, { created_at: at(2), started_at: at(2), completed_at: at(8) })] });
    const closed = rows(layout);
    expect(closed.map(label)).toEqual(["step:contract", "now:implement", "now"]);
    const line = closed.find((row) => row.kind === "step")!;
    expect(line.kind === "step" && line.step).toMatchObject({ owner: { type: "agent", id: IDS.atlas }, durationMs: 6 * 60_000, current: false });
    expect(rows(layout, ["contract"]).map(label)).toEqual(["step:contract", "early", "now:implement", "now"]);
  });

  it("keeps one line per stay when a task comes back to a step", () => {
    const back = [
      ...timeline,
      activity("act-3", "status_changed", at(20), { from: "implement", to: "contract" }),
      activity("act-4", "status_changed", at(30), { from: "contract", to: "implement" }),
    ];
    back.push(comment("again", { type: "agent", id: IDS.atlas }, "Back at the contract.", at(22)));
    const keys = rows(build({ timeline: back, tasks: [] })).map(label);
    expect(keys).toEqual(["step:contract", "step:implement", "step:contract", "now:implement"]);
  });

  it("folds a resolved thread to a bar, and one resolved by a reply around that reply", () => {
    const thread = (rootResolved: boolean) => build({
      timeline: [
        ...history,
        comment("root", ME, "A point.", at(11), rootResolved ? { resolved_at: at(15) } : {}),
        comment("r1", NOVA, "One.", at(12), { parent_id: "root" }),
        comment("r2", ME, "Two.", at(13), { parent_id: "root", ...(rootResolved ? {} : { resolved_at: at(15) }) }),
      ],
      tasks: [],
    });
    expect(rows(thread(true)).map(label).slice(-2)).toEqual(["now:implement", "resolved"]);
    expect(rows(thread(true), [], ["root"]).map(label).slice(-3)).toEqual(["root", "r1", "r2"]);
    expect(rows(thread(false)).map(label).slice(-3)).toEqual(["root", "replies-fold", "r2"]);
  });

  it("names the last agent heard in a step whose history names no holder", () => {
    const layout = build({ timeline: [...timeline, comment("said", NOVA, "Noted.", at(4))], tasks: [] });
    expect(layout.steps.find(({ step }) => step.statusKey === "contract")!.step.owner).toEqual(NOVA);
  });

  it("knows the step and the row of every comment, to land on one", () => {
    const layout = build({ timeline, tasks: [] });
    expect(layout.places.get("early")).toMatchObject({ key: "comment:early" });
    expect(layout.places.get("early")!.stepId).toBe(layout.steps.find(({ step }) => step.statusKey === "contract")!.step.id);
  });
});

describe("a long task", () => {
  it("lays out 1,000 comments and 200 runs quickly, and draws only the open step", () => {
    const scenario = long(1000, 200);
    const started = performance.now();
    const layout = build({ timeline: scenario.timeline, tasks: scenario.tasks });
    const drawn = rows(layout);
    const elapsed = performance.now() - started;
    expect(layout.places.size).toBe(1200);
    expect(drawn.length).toBeLessThan(120);
    // A generous bound: this guards against a quadratic pass, not a slow machine.
    expect(elapsed).toBeLessThan(2000);
  });
});

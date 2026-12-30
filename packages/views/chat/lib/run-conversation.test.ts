import { describe, expect, it } from "vitest";
import { DEFAULT_RUN_VIEW_SETTINGS as SETTINGS } from "@multica/core/chat/run-view-store";
import type { TaskMessagePayload } from "@multica/core/types/events";
import { buildTimeline } from "../../common/task-transcript/build-timeline";
import { buildRunConversation, picturesOf, runNow, waitedMs, type RunEntry } from "./run-conversation";

const T0 = Date.parse("2026-01-05T10:00:00Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

/** `say`, `call` and `fail` write the log of an invented run. */
function log() {
  const messages: TaskMessagePayload[] = [];
  const add = (type: string, minute: number, rest: object) =>
    messages.push({ task_id: "t", issue_id: "i", seq: messages.length + 1, type, created_at: at(minute), ...rest } as TaskMessagePayload);
  const api = {
    messages,
    say: (minute: number, content: string) => (add("text", minute, { content }), api),
    think: (minute: number, content: string) => (add("thinking", minute, { content }), api),
    fail: (minute: number, content: string) => (add("error", minute, { content }), api),
    call: (id: string, from: number, input: object, tool = "Bash") => (add("tool_use", from, { tool, call_id: id, input }), api),
    done: (id: string, to: number, output = "ok") => (add("tool_result", to, { tool: "Bash", call_id: id, output }), api),
    build: (steers: Parameters<typeof buildRunConversation>[1] = [], ended?: string) =>
      buildRunConversation(buildTimeline(messages), steers, SETTINGS, ended),
  };
  return api;
}
const kinds = (entries: readonly RunEntry[]) => entries.map((entry) => entry.kind);

describe("buildRunConversation", () => {
  it("keeps every sentence, in order, and folds the older ones", () => {
    const run = log();
    for (let i = 0; i < 60; i += 1) run.say(i, `Sentence ${i}.`).call(`c${i}`, i, { command: "ls" }).done(`c${i}`, i);
    const { older, recent, lastMessage } = run.build();
    const said = [...older!.entries, ...recent].flatMap((entry) => (entry.kind === "message" ? [entry.text] : []));
    expect(said).toEqual(Array.from({ length: 60 }, (_, i) => `Sentence ${i}.`));
    expect(older).toMatchObject({ messages: 53, steps: 53, from: at(0), to: at(52) });
    expect(recent.filter((entry) => entry.kind === "message")).toHaveLength(7);
    expect(lastMessage).toBe("Sentence 59.");
  });

  it("leaves a short run open, and does not show reasoning as a sentence", () => {
    const { older, recent } = log().think(0, "Hmm").say(1, "Here.").build();
    expect(older).toBeNull();
    expect(kinds(recent)).toEqual(["message"]);
  });

  it("folds the steps between two sentences in one row", () => {
    const run = log().say(0, "Start.");
    for (let i = 0; i < 5; i += 1) run.call(`c${i}`, i, { command: `echo ${i}` }).done(`c${i}`, i + 1);
    const [, row] = run.say(6, "Done.").build().recent;
    expect(row).toMatchObject({ kind: "steps", from: T0, to: T0 + 5 * 60_000, open: false });
    expect(row?.kind === "steps" && row.steps).toHaveLength(5);
  });

  it("shows a wait apart from work, and counts shared moments once", () => {
    const run = log()
      .say(0, "Waiting.")
      .call("a", 0, { command: "gh run watch 1" })
      .call("b", 1, { command: "until test -f done; do sleep 20; done" })
      .done("a", 10)
      .done("b", 20)
      .call("c", 20, { command: "pnpm build" })
      .done("c", 50)
      .build();
    expect(kinds(run.recent)).toEqual(["message", "wait", "steps"]);
    expect(run.recent[1]).toMatchObject({ from: T0, to: T0 + 20 * 60_000 });
    expect(waitedMs(run.waits, T0 + 60 * 60_000)).toBe(20 * 60_000);
  });

  it("closes the steps of an ended run", () => {
    const run = log().call("a", 0, { command: "sleep 600" }).build([], at(5));
    expect(run.running).toEqual([]);
    expect(run.recent[0]).toMatchObject({ kind: "wait", open: false, to: T0 + 5 * 60_000 });
  });

  it("puts a delivered message where the agent read it", () => {
    const steer = { id: "m", actorType: "member", actorId: "u", content: "skip the docs", deliveredAt: at(2) };
    const { recent } = log().say(1, "One.").say(1, "").call("a", 1, { command: "ls" }).done("a", 1).say(3, "Two.").build([steer]);
    expect(kinds(recent)).toEqual(["message", "steps", "steer", "message"]);
  });

  it("hides secrets in what is said and done", () => {
    const token = `ghp_${"a1B2".repeat(9)}`;
    const { recent, lastMessage } = log().say(0, `Token ${token}`).fail(1, `Bad ${token}`).build();
    expect(JSON.stringify(recent)).not.toContain(token);
    expect(lastMessage).not.toContain(token);
  });
});

describe("runNow", () => {
  const started = at(0);
  it("says what the agent does and since when", () => {
    expect(runNow(log().build(), started)).toEqual({ kind: "thinking", since: T0 });
    expect(runNow(log().say(3, "Hello.").build(), started)).toEqual({ kind: "thinking", since: T0 + 3 * 60_000 });
    const waiting = log().say(3, "Hello.").call("a", 4, { command: "sleep 60" }).done("a", 5).call("b", 5, { command: "sleep 60" });
    expect(runNow(waiting.build(), started)).toEqual({ kind: "waiting", since: T0 + 4 * 60_000 });
    expect(runNow(waiting.call("c", 6, { command: "pnpm test" }).build(), started)).toMatchObject({
      kind: "step",
      since: T0 + 6 * 60_000,
      step: { call: { input: { command: "pnpm test" } } },
    });
  });
});

it("finds the images a run opened, once each", () => {
  const { recent } = log()
    .call("a", 0, { file_path: "/run/shot.png" }, "Read")
    .call("b", 0, { file_path: "/run/shot.png" }, "Read")
    .call("c", 0, { path: "other.JPG" }, "view_image")
    .call("d", 0, { file_path: "/run/code.ts" }, "Read")
    .build();
  expect(recent[0]?.kind === "steps" && picturesOf(recent[0].steps)).toEqual(["/run/shot.png", "other.JPG"]);
});

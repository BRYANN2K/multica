import type { RunViewSettings } from "@multica/core/chat/run-view-store";
import type { DeliveredSteer } from "@multica/core/issues/run-steering";
import { buildSteps, type TraceCallStep } from "../../common/task-transcript/build-steps";
import type { TimelineItem } from "../../common/task-transcript/build-timeline";
import { toolCallDetailsHidden } from "../../common/task-transcript/tool-call-semantics";
import { redactSecrets } from "../../common/task-transcript/redact";
import { readCommandInput, readImageResult, unwrapToolOutput } from "../../common/task-transcript/trace-event-presenter";
import { interleaveTranscriptSteers } from "../../common/task-transcript/transcript-steers";
import { isWaitCommand } from "./run-waits";

/** A run read as a conversation: what the agent said, and what it did between two sentences. */
export type RunEntry =
  | { kind: "message"; key: string; text: string; at?: string }
  | { kind: "error"; key: string; text: string; at?: string }
  | { kind: "steer"; key: string; steer: DeliveredSteer; at?: string }
  | RunSteps<"steps">
  | RunSteps<"wait">;

/** Steps that follow each other: work, or waiting. */
export interface RunSteps<Kind extends "steps" | "wait" = "steps" | "wait"> {
  kind: Kind;
  key: string;
  steps: TraceCallStep[];
  from?: number;
  to?: number;
  /** A step is still running. */
  open: boolean;
}

/** The older part, folded in one row. */
export interface RunOlder {
  entries: RunEntry[];
  from?: string;
  to?: string;
  messages: number;
  steps: number;
  pictures: string[];
}

export interface RunActivity {
  key: string;
  step: TraceCallStep;
  command: string | null;
  output: string | null;
}

export interface RunConversation {
  activity: RunActivity | null;
  older: RunOlder | null;
  recent: RunEntry[];
  /** The agent's last sentence. */
  lastMessage: string | null;
  waits: TraceCallStep[];
  /** Calls with no result yet, oldest first. */
  running: TraceCallStep[];
  /** When the last thing in the log happened. */
  lastAt: number | undefined;
}

function ms(iso: string | undefined | null): number | undefined {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(at) ? undefined : at;
}

export function commandOf(step: TraceCallStep): string | null {
  if (toolCallDetailsHidden(step.call, step.result)) return null;
  return readCommandInput(step.call?.input)?.command ?? null;
}

const IMAGE = /\.(?:png|jpe?g|gif|webp|avif|bmp)$/i;

/** The images a step opened, as the agent named them. */
export function picturesOf(steps: readonly TraceCallStep[]): string[] {
  const found = new Set<string>();
  for (const { call, result } of steps) {
    if (!call?.input || toolCallDetailsHidden(call, result)) continue;
    for (const key of ["file_path", "path"]) {
      const path = call.input[key];
      if (typeof path === "string" && IMAGE.test(path)) found.add(path);
    }
  }
  return [...found];
}

/** The newest unfinished work wins, even when parallel calls complete out of order.
 * A finished call is recent only until the next message, error or wait. */
function latestActivity(steps: ReturnType<typeof buildSteps>, settings: RunViewSettings, taskId: string): RunActivity | null {
  let active: TraceCallStep | undefined;
  let recent: TraceCallStep | undefined;
  let lastSeq = -Infinity;
  for (const step of steps) {
    if (step.kind === "thinking") continue;
    const seq = step.kind === "call" ? step.result?.seq ?? step.seq : step.seq;
    const command = step.kind === "call" ? commandOf(step) : null;
    const work = step.kind === "call" && !(command && isWaitCommand(command, settings)) ? step : undefined;
    if (work && !work.result) active = work;
    if (seq > lastSeq) {
      lastSeq = seq;
      recent = work;
    }
  }
  const step = active ?? recent;
  if (!step) return null;
  const command = commandOf(step);
  const raw = toolCallDetailsHidden(step.call, step.result) ? null : step.result?.output;
  const output = raw ? unwrapToolOutput(raw).trim() : "";
  return {
    key: `activity:${taskId}:${step.seq}`,
    step,
    command: command ? redactSecrets(command) : null,
    output: output && !readImageResult(output) ? redactSecrets(output).slice(-1200) : null,
  };
}

export function buildRunConversation(
  items: TimelineItem[],
  steers: readonly DeliveredSteer[],
  settings: RunViewSettings,
  /** When the run ended: a call without a result did not outlive it. */
  endedAt?: string | null,
  runningTaskId?: string,
): RunConversation {
  const entries: RunEntry[] = [];
  const waits: TraceCallStep[] = [];
  const running: TraceCallStep[] = [];
  const end = ms(endedAt);
  let lastMessage: string | null = null;

  const steps = buildSteps(items);
  const activity = runningTaskId && !endedAt ? latestActivity(steps, settings, runningTaskId) : null;
  for (const step of interleaveTranscriptSteers(steps, steers)) {
    if (step.kind === "steer") {
      entries.push({ kind: "steer", key: `steer:${step.steer.id}`, steer: step.steer, at: step.startedAt });
      continue;
    }
    // Reasoning is not something the agent said. "Details" has it.
    if (step.kind === "thinking") continue;
    if (step.kind !== "call") {
      const text = step.item.content?.trim();
      if (!text) continue;
      entries.push({ kind: step.kind === "error" ? "error" : "message", key: `${step.seq}`, text, at: step.startedAt });
      if (step.kind === "text") lastMessage = text;
      continue;
    }
    const command = commandOf(step);
    const kind = command !== null && isWaitCommand(command, settings) ? "wait" : "steps";
    const open = !step.result && end === undefined;
    const from = ms(step.startedAt);
    const to = ms(step.endedAt) ?? end;
    if (kind === "wait") waits.push(step);
    if (open) running.push(step);
    if (step === activity?.step) continue;
    const last = entries[entries.length - 1];
    if (last && last.kind === kind) {
      last.steps.push(step);
      last.open ||= open;
      last.from ??= from;
      if (to !== undefined) last.to = Math.max(last.to ?? to, to);
    } else {
      entries.push({ kind, key: `${step.seq}`, steps: [step], from, to, open } as RunEntry);
    }
  }

  const spoken = entries.flatMap((entry, index) => (entry.kind === "message" ? [index] : []));
  const cut = spoken.length > settings.openMessages ? spoken[spoken.length - settings.openMessages]! : 0;
  const lastItem = items[items.length - 1];
  return {
    activity,
    older: cut > 0 ? fold(entries.slice(0, cut)) : null,
    recent: entries.slice(cut),
    lastMessage,
    waits,
    running,
    lastAt: ms(lastItem?.created_at),
  };
}

function fold(entries: RunEntry[]): RunOlder {
  const times = entries.flatMap((entry) => {
    if (entry.kind !== "steps" && entry.kind !== "wait") return entry.at ? [entry.at] : [];
    return entry.steps[0]?.startedAt ? [entry.steps[0].startedAt] : [];
  });
  const steps = entries.flatMap((entry) => (entry.kind === "steps" || entry.kind === "wait" ? entry.steps : []));
  return {
    entries,
    from: times[0],
    to: times[times.length - 1],
    messages: entries.filter((entry) => entry.kind === "message").length,
    steps: steps.length,
    pictures: picturesOf(steps),
  };
}

/** Time covered by the waits, counting the moments they share once. */
export function waitedMs(waits: readonly TraceCallStep[], now: number): number {
  const spans = waits
    .flatMap((step) => {
      const from = ms(step.startedAt);
      return from === undefined ? [] : [[from, Math.max(from, ms(step.endedAt) ?? now)] as const];
    })
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let until = -Infinity;
  for (const [from, to] of spans) {
    total += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }
  return total;
}

export type RunNow =
  | { kind: "waiting"; since: number | undefined }
  | { kind: "step"; since: number | undefined; step: TraceCallStep }
  | { kind: "thinking"; since: number | undefined };

/** What a running agent is doing. Work wins over a wait left in the background. */
export function runNow({ recent, waits, running, lastAt }: RunConversation, startedAt: string | null): RunNow {
  const waiting = new Set(waits);
  const work = running.filter((step) => !waiting.has(step));
  if (work.length > 0) {
    const step = work[work.length - 1]!;
    return { kind: "step", step, since: ms(step.startedAt) };
  }
  if (running.length > 0) {
    // Waits that follow each other without a word are one wait.
    const last = recent[recent.length - 1];
    return { kind: "waiting", since: (last?.kind === "wait" ? last.from : undefined) ?? ms(running[0]!.startedAt) };
  }
  return { kind: "thinking", since: lastAt ?? ms(startedAt) };
}

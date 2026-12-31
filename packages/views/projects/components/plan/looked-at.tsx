"use client";

// What the agent did before it asked: its last tool calls, with their time.

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { taskMessagesOptions } from "@multica/core/chat/queries";
import { FileSearch, Globe, Terminal } from "@multica/ui/icons";
import { useThinkingStepLabels } from "../../../chat/components/chat-thinking-stream";
import { spentOn, StepTime } from "../../../chat/components/step-time";
import { buildThinkingEntries, type ThinkingStepEntry } from "../../../chat/lib/thinking-steps";
import type { TraceCallStep } from "../../../common/task-transcript/build-steps";
import { buildTimeline } from "../../../common/task-transcript/build-timeline";

/** How many of them are shown: what led to the question, not the whole run. */
const SHOWN = 4;

interface Row {
  entry: Extract<ThinkingStepEntry, { kind: "search" | "step" }>;
  calls: TraceCallStep[];
}

export function LookedAt({ taskId, heading }: { taskId: string; heading: string }) {
  const { data } = useQuery(taskMessagesOptions(taskId));
  const labels = useThinkingStepLabels();
  const rows = useMemo(
    () =>
      buildThinkingEntries(buildTimeline(data ?? []), labels)
        .entries.flatMap((entry): Row[] => {
          if (entry.kind === "search") return [{ entry, calls: entry.calls }];
          return entry.kind === "step" && entry.call ? [{ entry, calls: [entry.call] }] : [];
        })
        .slice(-SHOWN),
    [data, labels],
  );
  if (rows.length === 0) return null;
  return (
    <section aria-label={heading} data-slot="looked-at" className="flex flex-col gap-2">
      <h3 className="text-label font-medium text-muted-foreground">{heading}</h3>
      <ul className="flex flex-col gap-1.5">
        {rows.map(({ entry, calls }) => {
          const Icon = entry.kind === "search" ? (entry.icon === "globe" ? Globe : FileSearch) : Terminal;
          const command = entry.kind === "step" ? entry.commandParts : undefined;
          const spent = spentOn(calls);
          return (
            <li key={entry.key} className="flex min-w-0 items-center gap-2 text-label text-muted-foreground">
              <Icon aria-hidden className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {command ? (
                  <>
                    {command.prefix} <code className="font-mono text-micro">{command.command}</code> {command.suffix}
                  </>
                ) : (
                  entry.label
                )}
              </span>
              {spent !== null && <StepTime ms={spent} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

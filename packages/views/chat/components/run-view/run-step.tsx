"use client";

import { useCallback } from "react";
import { BookOpenText, FileText, Globe, Plug, Search, Terminal } from "@multica/ui/icons";
import type { TraceCallStep } from "../../../common/task-transcript/build-steps";
import { redactSecrets } from "../../../common/task-transcript/redact";
import {
  resolveToolCallEvent,
  toolCallDetailsHidden,
  toolCallEventSummary,
  toolCallLabel,
} from "../../../common/task-transcript/tool-call-semantics";
import { traceToolArgSummary } from "../../../common/task-transcript/trace-event-presenter";
import { useToolCallLabels } from "../../../common/task-transcript/use-tool-call-labels";
import { commandOf } from "../../lib/run-conversation";
import { summarizeShellCommand } from "../../lib/thinking-steps";

/** One line for a step, with the secrets hidden as in the run's details. */
export function useStepText(): (step: TraceCallStep) => string {
  const labels = useToolCallLabels();
  return useCallback(
    (step) => {
      const command = commandOf(step);
      if (command !== null) return redactSecrets(summarizeShellCommand(command));
      const event = step.call ?? step.result;
      const hidden = toolCallDetailsHidden(step.call, step.result);
      const semantics = event ? resolveToolCallEvent(step.tool, event, hidden) : null;
      const name = semantics ? toolCallLabel(semantics, labels) : step.tool;
      const summary = toolCallEventSummary(semantics, step.call, hidden, traceToolArgSummary, labels);
      return redactSecrets(summary ? `${name} · ${summary}` : name);
    },
    [labels],
  );
}

/** What kind of step it is, read from its input and not from a list of tool names. */
export function StepIcon({ step }: { step: TraceCallStep }) {
  const className = "size-3.5 shrink-0 text-faint-foreground";
  const semantics = step.call ? resolveToolCallEvent(step.tool, step.call) : null;
  const input = step.call?.input;
  if (semantics) return semantics.kind === "skill" ? <BookOpenText aria-hidden className={className} /> : <Plug aria-hidden className={className} />;
  if (commandOf(step) !== null) return <Terminal aria-hidden className={className} />;
  if (input?.file_path || input?.path) return <FileText aria-hidden className={className} />;
  if (input?.url) return <Globe aria-hidden className={className} />;
  if (input?.pattern || input?.query) return <Search aria-hidden className={className} />;
  return <Terminal aria-hidden className={className} />;
}

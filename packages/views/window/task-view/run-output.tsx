"use client";

/** What a run says as it goes, drawn as a terminal: its commands, their output and its words. */

import { useEffect, useMemo, useRef } from "react";
import { useTaskMessages } from "@multica/core/chat/queries";
import type { AgentTask } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { Button } from "@multica/ui/components/ui/button";
import { hasEnded } from "../../chat/components/run-view/use-card-run";
import { buildTimeline, TranscriptButton, type TimelineItem } from "../../common/task-transcript";
import { useT } from "../../i18n";

/** The newest lines; the whole run is in the transcript. */
const LINES = 200;
const OUTPUT_LINES = 12;

const COMMAND_KEYS = ["command", "cmd", "file_path", "path", "pattern", "query", "url"];

function linesOf(item: TimelineItem, hidden: string): { text: string; dim?: boolean; bad?: boolean }[] {
  if (item.type === "tool_use") {
    if (item.detailsHidden) return [{ text: `${item.tool ?? ""} ${hidden}`, dim: true }];
    const input = item.input ?? {};
    const said = COMMAND_KEYS.map((key) => input[key]).find((v): v is string => typeof v === "string" && v !== "");
    const shell = typeof input.command === "string" || typeof input.cmd === "string";
    return [{ text: shell ? `$ ${said}` : [item.tool, said].filter(Boolean).join(" ") }];
  }
  if (item.type === "tool_result") {
    const all = (item.output ?? "").replace(/\n+$/, "").split("\n");
    return all.filter((line, i) => i >= all.length - OUTPUT_LINES && line !== "").map((text) => ({ text, dim: true }));
  }
  if (item.type === "error") return [{ text: item.content ?? "", bad: true }];
  if (item.type === "text") return (item.content ?? "").split("\n").filter(Boolean).map((text) => ({ text }));
  return [];
}

export function RunOutput({ task }: { task: AgentTask }) {
  const { t } = useT("factory");
  const { getAgentName } = useActorName();
  const live = !hasEnded(task);
  const name = getAgentName(task.agent_id);
  const messages = useTaskMessages(task, live);
  const hidden = t(($) => $.view.output_hidden);
  const items = useMemo(() => buildTimeline(messages.data ?? []), [messages.data]);
  const lines = useMemo(() => items.flatMap((item) => linesOf(item, hidden)).slice(-LINES), [items, hidden]);
  const box = useRef<HTMLDivElement>(null);
  // Follows the end unless the reader has scrolled up.
  const atEnd = useRef(true);
  useEffect(() => {
    if (atEnd.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);

  return (
    <section aria-label={t(($) => $.view.output)} className="flex min-h-0 flex-col border-t bg-muted/30">
      <div className="flex shrink-0 items-center gap-3 px-3 pt-2 pb-1 text-caption">
        <h3 className="font-medium">{t(($) => $.view.output)}</h3>
        <span className="min-w-0 truncate text-muted-foreground">
          {live ? t(($) => $.view.output_working, { name }) : t(($) => $.view.output_last, { name })}
        </span>
        <span className="ml-auto shrink-0">
          <TranscriptButton task={task} agentName={name} isLive={live} title={t(($) => $.view.transcript)} />
        </span>
      </div>
      <div
        ref={box}
        tabIndex={0}
        dir="ltr"
        onScroll={(event) => {
          const el = event.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        className="min-h-0 flex-1 overflow-auto px-3 pb-2 font-mono text-caption leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {messages.isError ? (
          <p role="alert" className="text-destructive">
            {t(($) => $.view.failed)}{" "}
            <Button size="xs" variant="outline" onClick={() => void messages.refetch()}>
              {t(($) => $.view.retry)}
            </Button>
          </p>
        ) : lines.length === 0 ? (
          <p className="text-muted-foreground">{messages.isPending ? t(($) => $.view.loading) : t(($) => $.view.output_none)}</p>
        ) : (
          lines.map((line, i) => (
            <div key={i} className={line.bad ? "break-words text-destructive" : line.dim ? "break-words whitespace-pre-wrap text-muted-foreground" : "break-words whitespace-pre-wrap"}>
              {line.text}
            </div>
          ))
        )}
      </div>
    </section>
  );
}

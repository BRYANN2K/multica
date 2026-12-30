"use client";

import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { LINE_Y, stepLineLayout, type StepLineItem, type StepTone } from "./step-line-layout";

const NODE: Record<StepTone, string> = {
  agent: "bg-success",
  you: "bg-warning",
  idle: "bg-muted-foreground",
  empty: "bg-background inset-ring-2 inset-ring-muted-foreground/50",
};

/** The workflow's steps above their columns, with the ways back it allows. */
export function StepLine({ items }: { items: StepLineItem[] }) {
  const { t } = useT("tasks");
  const { x, arcs, width } = stepLineLayout(items);
  if (items.length === 0) return null;
  const first = x.get(items[0]!.key)!;
  const last = x.get(items[items.length - 1]!.key)!;
  const labelOf = new Map(items.map((item) => [item.key, item.label]));
  return (
    <div data-slot="step-line" className="relative shrink-0" style={{ width, height: LINE_Y + 8 }}>
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible">
        {arcs.map((arc) => (
          <g key={arc.from} fill="none" strokeWidth={1.25} className="stroke-muted-foreground/60">
            <path d={arc.path} strokeDasharray="2 4" />
            <path d={arc.head} />
          </g>
        ))}
      </svg>
      <span aria-hidden className="absolute h-0.5 bg-border" style={{ left: first, width: last - first, top: LINE_Y - 1 }} />
      <ol aria-label={t(($) => $.board.steps_label)}>
        {items.map((item) => {
          const back = item.backKey === null ? undefined : labelOf.get(item.backKey);
          const text = [
            t(($) => $.board.step[item.tone], { step: item.label }),
            back ? t(($) => $.board.returns_to, { step: back }) : null,
          ]
            .filter(Boolean)
            .join(". ");
          return (
            <li
              key={item.key}
              title={text}
              className={cn("absolute size-3 -translate-1/2 rounded-full", NODE[item.tone])}
              style={{ left: x.get(item.key), top: LINE_Y }}
            >
              <span className="sr-only">{text}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

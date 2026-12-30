"use client";

import { ListOrdered } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { listOf, recordOf, textOf } from "./config";
import { BlockFrame, ROW, StateDot, type BlockProps } from "./frame";

export function StepsBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const steps = listOf(block.config?.items).flatMap((item) => {
    const record = recordOf(item);
    const label = textOf(record.text);
    const state = record.state === "done" ? ("done" as const) : record.state === "current" ? ("current" as const) : ("todo" as const);
    return label ? [{ label, state }] : [];
  });
  if (steps.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.steps)} icon={ListOrdered}>
      <ol>
        {steps.map(({ label, state }, index) => (
          <li key={index} className={ROW} aria-current={state === "current" ? "step" : undefined}>
            <StateDot tone={state === "done" ? "success" : state === "current" ? "warning" : "muted"} />
            <span className="min-w-0 flex-1 truncate" title={label}>
              {label}
            </span>
            <span className="shrink-0 text-muted-foreground">{t(($) => $.steps[state])}</span>
          </li>
        ))}
      </ol>
    </BlockFrame>
  );
}

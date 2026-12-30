"use client";

import { countPlan } from "@multica/core/projects/plan";
import { useT } from "../../i18n";
import { usePlan } from "../../projects/components/plan/use-plan";
import { cn } from "@multica/ui/lib/utils";
import { usePanelContext } from "../panel-context";
import { BlockFrame, type BlockProps } from "./frame";

const SHOWN = ["you", "running", "blocked", "nobody"] as const;

/** The open cards, by who holds them. */
export function CountsBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const plan = usePlan(wsId);
  if (plan.cards.length === 0) return null;
  const counts = countPlan(plan.cards);
  return (
    <BlockFrame block={block}>
      <dl className="flex justify-between gap-2">
        {SHOWN.map((group) => (
          <div key={group} className="flex min-w-0 flex-col-reverse">
            <dt className="truncate text-caption text-muted-foreground">{t(($) => $.counts[group])}</dt>
            <dd className={cn("text-title font-semibold tabular-nums", group === "you" && counts.you > 0 && "text-warning")}>{counts[group]}</dd>
          </div>
        ))}
      </dl>
    </BlockFrame>
  );
}

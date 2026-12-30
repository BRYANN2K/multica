"use client";

import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { TriangleAlert } from "@multica/ui/icons";
import { AppLink } from "../../navigation";
import { useT } from "../../i18n";
import { usePlan } from "../../projects/components/plan/use-plan";
import { usePanelContext } from "../panel-context";
import { BlockFrame, ROW_BUTTON, type BlockProps } from "./frame";

const SHOWN = 5;

/** Cards that stopped with nobody on them. */
export function NobodyBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const paths = useWorkspacePaths();
  const cards = usePlan(wsId).cards.filter((card) => card.group === "nobody");
  if (cards.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.nobody)} icon={TriangleAlert} aside={<span className="tabular-nums">{cards.length}</span>}>
      {cards.slice(0, SHOWN).map(({ issue }) => (
        <AppLink key={issue.id} href={paths.issueDetail(issueRouteRef(issue))} className={ROW_BUTTON}>
          <span className="min-w-0 flex-1 truncate">{issue.title}</span>
          <span className="shrink-0 text-muted-foreground">{t(($) => $.nobody.open)}</span>
        </AppLink>
      ))}
    </BlockFrame>
  );
}

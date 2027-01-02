"use client";

/** What waits for the person, before anything is typed: the same decisions as the Inbox and its count. */

import { Command as CommandPrimitive } from "cmdk";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { ActorAvatar } from "../common/actor-avatar";
import { Bell } from "@multica/ui/icons";
import { useT } from "../i18n";
import { decisionProject } from "../projects/components/plan/pilot-model";
import { useDecisions } from "../projects/components/plan/use-decisions";
import { decisionHref, decisionTitle, saidByStep } from "../window/inbox/decision-line";
import { useDecisionPlaces } from "../window/inbox/use-decision-places";
import { StepMark } from "../window/task-frame/step-mark";
import { usePalette } from "./palette-context";
import { PaletteGroup, ROW_CLASS, ROW_ICON_CLASS, RowHint } from "./rows";

/** The commands stay in view under them; the heading says how many there are. */
const LINES = 5;

export function ForYouGroup() {
  const { t } = useT("window");
  const { t: tPilot } = useT("pilot");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const palette = usePalette();
  const { list, counted, plan } = useDecisions(wsId, true, true);
  const places = useDecisionPlaces(wsId, list, plan);
  if (list.length === 0) return null;
  return (
    <PaletteGroup
      heading={
        <>
          <span>{t(($) => $.studio.for_you)}</span>
          {counted && list.length > LINES && <span className="ml-auto tabular-nums">{list.length}</span>}
        </>
      }
    >
      {list.slice(0, LINES).map((decision) => {
        const place = places(decision);
        const mark = place.studio ?? place.step;
        const issue = decision.card?.issue;
        const title = decisionTitle(decision, plan.projects.find((project) => project.id === decisionProject(decision))?.title);
        const asked = place.step && saidByStep(decision) ? place.step.name : tPilot(($) => $.kind[decision.kind]);
        return (
          <CommandPrimitive.Item
            key={decision.key}
            data-mc="palette-item"
            data-type="for-you"
            data-prefetch-issue-id={issue?.id}
            data-prefetch-issue-identifier={issue?.identifier}
            value={`for-you:${decision.key}`}
            onSelect={() => palette.navigate(decisionHref(paths, decision))}
            className={ROW_CLASS}
          >
            {mark ? (
              <StepMark statusKey={mark.key} category={mark.category} icon={mark.icon} className={ROW_ICON_CLASS} />
            ) : decision.agentId ? (
              <ActorAvatar actorType="agent" actorId={decision.agentId} size="xs" profileLink={false} />
            ) : (
              <Bell aria-hidden className={ROW_ICON_CLASS} />
            )}
            <span dir="auto" className="min-w-0 flex-1 truncate">{title || asked}</span>
            {title && <RowHint>{asked}</RowHint>}
          </CommandPrimitive.Item>
        );
      })}
    </PaletteGroup>
  );
}

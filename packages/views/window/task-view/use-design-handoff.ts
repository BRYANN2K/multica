"use client";

/** What a task of a project with a canvas hands on: its screens, its criteria and its choices. */
import { useQuery } from "@tanstack/react-query";
import { canvasLink, designHandoff, sanitizeCanvasText } from "@multica/core/design-canvas";
import { readChoices } from "@multica/core/issues/choices";
import { issueTimelineOptions } from "@multica/core/issues/queries";
import { usePlanStore } from "@multica/core/projects/plan-store";
import type { Issue, TimelineEntry } from "@multica/core/types";
import { useT } from "../../i18n";
import { useCardCriteria } from "../../issues/components/criteria/criteria-section";
import { useTaskCanvasEntry } from "./canvas-live-context-store";
import { useProjectCanvas, useTaskScreens, type TaskScreens } from "./use-design-docs";

const NO_TIMELINE: TimelineEntry[] = [];

export function useDesignContract(issue: Issue, screens: Pick<TaskScreens, "screens">) {
  const { t } = useT("factory");
  const { data: timeline = NO_TIMELINE } = useQuery(issueTimelineOptions(issue.id));
  const { rows } = useCardCriteria(issue, timeline);
  const choiceWords = usePlanStore((s) => s.settings.choiceWords);
  return designHandoff({
    screens: screens.screens.map(({ frame, link, status, missing }) => ({
      name: sanitizeCanvasText(frame.name, 120) || t(($) => $.view.canvas.plain_frame),
      url: link,
      category: status.category,
      missing,
    })),
    criteria: rows,
    choices: readChoices(timeline, choiceWords)?.text ?? null,
    words: {
      notApproved: (screen) => t(($) => $.view.canvas_docs.next_not_approved, { screen }),
      missing: (screen, state) => t(($) => $.view.canvas_docs.next_missing, { screen, state }),
    },
  });
}

/** The same, read from the task alone; null where its project has no canvas. */
export function useDesignHandoff(issue: Issue) {
  const { t } = useT("factory");
  const canvas = useProjectCanvas(issue);
  const screens = useTaskScreens(issue, canvas);
  const contract = useDesignContract(issue, screens);
  const plain = t(($) => $.view.canvas.plain_frame);
  // The frame on screen leaves once approved, also when the task never linked it.
  const frame = useTaskCanvasEntry(issue.id)?.selection.frame;
  const extra =
    canvas.canvasUrl && canvas.canvasId && frame?.canvasId === canvas.canvasId && ["approved", "done"].includes(frame.approval?.category ?? "") && !screens.linked.includes(frame.id)
      ? [{ label: sanitizeCanvasText(frame.name, 120) || plain, url: canvasLink(canvas.canvasUrl, { canvasId: canvas.canvasId, frameId: frame.id }) ?? canvas.canvasUrl }]
      : [];
  const links = [...extra, ...contract.links];
  // Linked but unread: said, or the next studio would take their absence for a fact.
  const unread = screens.linked.length > 0 && (!screens.readable || !!screens.error);
  return {
    contract: !canvas.canvasUrl
      ? null
      : unread
        ? { ...contract, links, not_checked: [t(($) => $.view.canvas_docs.next_unread), ...contract.not_checked] }
        : { ...contract, links },
    /** The linked screens the canvas does not call approved yet. */
    unapproved: screens.screens
      .filter(({ status }) => status.category !== "approved" && status.category !== "done")
      .map(({ frame: screen }) => sanitizeCanvasText(screen.name, 120) || plain),
    loading: (!!issue.project_id && canvas.resources.isPending) || (!!canvas.canvasUrl && screens.loading),
  };
}

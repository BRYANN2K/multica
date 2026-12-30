import { scrollToTimelineComment as land } from "../../utils/scroll-to-timeline-comment";
import type { TaskTab } from "./task-view";

/** Fired on the scroll container when the page is about to land in a tab. */
export const SHOW_TAB_EVENT = "multica:show-task-tab";

/** Brings a tab in front before a jump into it. Without tabs, nobody listens. */
export function showTaskTab(from: HTMLElement | null, tab: TaskTab) {
  from?.dispatchEvent?.(new CustomEvent<TaskTab>(SHOW_TAB_EVENT, { detail: tab, bubbles: true }));
}

/** Brings in front the tab that hides this element. True when one did. */
export function showTabOf(element: Element | null): boolean {
  const pane = element?.closest<HTMLElement>("[data-task-tab]");
  if (!pane?.hidden) return false;
  showTaskTab(pane, pane.dataset.taskTab as TaskTab);
  return true;
}

/** Every jump to a comment first brings the exchanges in front. */
export function scrollToTimelineComment(options: Parameters<typeof land>[0]) {
  showTaskTab(options.container, "activity");
  return land(options);
}

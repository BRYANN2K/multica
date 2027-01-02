// The button of a terminal, page or file header that moves it beside the
// center, and back.

import { createContext, useContext } from "react";
import { Columns2, X } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { useT } from "@multica/views/i18n";
import { useActiveGroup } from "@/stores/tab-store";
import { closeBeside, putBeside, useFramed } from "./frame";

/** True inside what is shown beside the center. */
export const InBeside = createContext(false);

/** The tab of a tool drawn inside a page, which is the one to move; null when the tool is the page. */
export const ToolTab = createContext<string | null>(null);

/**
 * Whether a key pressed now is for this pane. The center and the pane beside it
 * each listen on the window, so each takes what was typed in it.
 */
export function ownsKeys(event: Event, beside: boolean): boolean {
  const target = event.target;
  return (target instanceof Element && Boolean(target.closest("[data-beside-pane]"))) === beside;
}

export function BesideButton() {
  const { t } = useT("window");
  const framed = useFramed();
  const beside = useContext(InBeside);
  const activeId = useActiveGroup()?.activeTabId;
  const moved = useContext(ToolTab) ?? activeId;
  if (!framed) return null;
  return beside ? (
    <IconButton size="icon-xs" label={t(($) => $.beside.back)} onClick={closeBeside}>
      <X />
    </IconButton>
  ) : (
    <IconButton size="icon-xs" label={t(($) => $.beside.put)} onClick={() => moved && putBeside(moved)}>
      <Columns2 />
    </IconButton>
  );
}

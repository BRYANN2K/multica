"use client";

import { useEffect, useRef } from "react";

/** Where typing, an open menu or the pane beside keeps its own keys. */
const OWN_KEYS =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="radiogroup"], [data-beside-pane], [data-pane-bar]';

/**
 * J and K (and the arrows) move along a list from anywhere on the page, Enter
 * opens the row. A button or a link that has the focus keeps its own Enter.
 */
export function useListKeys({
  move,
  open,
}: {
  /** One row down (1) or up (-1). */
  move: (by: 1 | -1) => void;
  open: () => void;
}) {
  const latest = useRef({ move, open });
  latest.current = { move, open };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (target?.closest(OWN_KEYS) || active?.closest(OWN_KEYS)) return;
      const row = target?.closest("[data-row-key]");
      if (event.key === "Enter") {
        if (!row && target?.closest("button, a, [role=button], [role=tab], [role=combobox], summary")) return;
        // A row that is a link opens by itself; one that is a button only selects when pressed.
        if (row && target?.closest("a")) return;
        event.preventDefault();
        if (!event.repeat) latest.current.open();
        return;
      }
      const by =
        event.key === "j" || (row && event.key === "ArrowDown") ? 1 : event.key === "k" || (row && event.key === "ArrowUp") ? -1 : 0;
      if (!by) return;
      event.preventDefault();
      latest.current.move(by);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

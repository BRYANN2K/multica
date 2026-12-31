"use client";

import { createContext, useContext } from "react";

/**
 * What a page of before is told when it is drawn as a block of a section: which
 * of its parts to show, and where its save mark goes. Without it (null) a page
 * is drawn exactly as it always was.
 */
export interface SettingsBlock {
  /** Only these parts of the page (`SettingsSection` anchors). */
  only?: readonly string[];
  /** Every part but these. */
  without?: readonly string[];
  /** Lines (`SettingsRow` anchors) left out here: shown elsewhere, or with no effect now. */
  hiddenRows?: readonly string[];
  /** Something to know before changing a line, said under it. */
  notes?: Readonly<Record<string, string>>;
  /** One part drawn further down the section, as the account's deletion is. */
  move?: { anchor: string; to: HTMLElement | null };
  /** The page saves by itself and says so: its text fields need no mark of ours. */
  saves?: boolean;
  /** Something is still being sent to the server. */
  busy?: () => boolean;
  /** The line last changed; the page's save state is drawn there. */
  slot?: HTMLElement | null;
  setSlot?: (slot: HTMLElement | null) => void;
}

export const SettingsBlockContext = createContext<SettingsBlock | null>(null);

export const useSettingsBlock = (): SettingsBlock | null => useContext(SettingsBlockContext);

/** Whether a part of a page is drawn in this block. */
export function partShown(block: SettingsBlock | null, anchor: string | undefined): boolean {
  if (!block) return true;
  if (block.only) return !!anchor && block.only.includes(anchor);
  return !anchor || !block.without?.includes(anchor);
}

/** Inside a part that is shown, nothing more is filtered; lines and marks still are. */
export function insidePart(block: SettingsBlock): SettingsBlock {
  return { ...block, only: undefined, without: undefined, move: undefined };
}

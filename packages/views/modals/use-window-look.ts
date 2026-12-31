"use client";

import { useWindowStore } from "@multica/core/window";
import { isDesktopShell } from "../platform";
import { useInWindow } from "../window/window-host";

/**
 * The person works in the full window layout. Dialogs are mounted beside the
 * window rather than inside it, so the host alone cannot say: the setting on a
 * desktop shell does.
 */
export function useWindowLook(): boolean {
  const inWindow = useInWindow();
  const enabled = useWindowStore((s) => s.enabled);
  return inWindow || (enabled && isDesktopShell());
}

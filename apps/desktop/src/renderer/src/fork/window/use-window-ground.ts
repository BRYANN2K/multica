// Puts the chosen ground behind the full window, and takes it away with it.

import { useLayoutEffect, useSyncExternalStore } from "react";
import { useAppearanceStore } from "@multica/core/appearance";
import { getShortcutPlatform } from "@multica/core/shortcuts";
import { useWindowStore } from "@multica/core/window";

const ATTRIBUTE = "data-window-ground";
const AMOUNT = "--window-glass";

/** The system's own "reduce transparency". */
const query = () => window.matchMedia?.("(prefers-reduced-transparency: reduce)");
const listen = (onChange: () => void) => {
  const media = query();
  media?.addEventListener?.("change", onChange);
  return () => media?.removeEventListener?.("change", onChange);
};

export function useWindowGround(framed: boolean) {
  const wanted = useWindowStore((s) => s.ground);
  const contrast = useAppearanceStore((s) => s.highContrast);
  const reduced = useSyncExternalStore(listen, () => query()?.matches ?? false);
  const plain = !framed || contrast || reduced || wanted === "plain";
  const ground = plain ? null : wanted === "desktop" && getShortcutPlatform() !== "macos" ? "night" : wanted;

  const glass = useWindowStore((s) => (ground ? s.glass[ground] : 0));

  useLayoutEffect(() => {
    if (!ground) return;
    const root = document.documentElement;
    root.setAttribute(ATTRIBUTE, ground);
    if (ground === "desktop") window.desktopAPI.setWindowGlass?.(true);
    return () => {
      root.removeAttribute(ATTRIBUTE);
      if (ground === "desktop") window.desktopAPI.setWindowGlass?.(false);
    };
  }, [ground]);

  useLayoutEffect(() => {
    if (!ground) return;
    const root = document.documentElement;
    root.style.setProperty(AMOUNT, String(glass / 100));
    return () => void root.style.removeProperty(AMOUNT);
  }, [ground, glass]);
}

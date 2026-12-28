// The Ghostty engine and the look its terminals take. It is loaded with the
// first terminal rather than with the app: it weighs more than the workbench.

import type { ITerminalOptions, ITheme } from "ghostty-web";
import type { ForkTerminalAppearance } from "@shared/fork-workbench";
import { appTheme } from "./terminal-theme";

const BUNDLED_FONT = '"JetBrains Mono Variable"';

export interface TerminalEngine {
  ghostty: typeof import("ghostty-web");
  options: ITerminalOptions;
  /** Follows the app's theme only when the person has no Ghostty of their own. */
  theme: () => ITheme;
  ownTheme: boolean;
}

async function load(): Promise<TerminalEngine> {
  const [ghostty, appearance] = await Promise.all([
    import("ghostty-web").then(async (module) => {
      await module.init();
      return module;
    }),
    window.desktopAPI.forkWorkbench.getTerminalAppearance().catch(() => null),
  ]);
  const fontSize = appearance?.fontSize ?? 13;
  const fontFamily = fontStack(appearance);
  // Cells are measured once, so the font has to be there first.
  await document.fonts.load(`${fontSize}px ${fontFamily}`).catch(() => []);
  const colors = appearance?.colors;
  return {
    ghostty,
    ownTheme: Boolean(colors),
    theme: () => (colors ? { cursor: colors.foreground, cursorAccent: colors.background, ...colors } : appTheme()),
    options: {
      fontFamily,
      fontSize,
      cursorStyle: appearance?.cursorStyle ?? "block",
      cursorBlink: appearance?.cursorBlink ?? true,
      scrollback: 10_000,
    },
  };
}

/** Ghostty falls back to JetBrains Mono too, which the app already carries. */
function fontStack(appearance: ForkTerminalAppearance | null): string {
  const own = appearance?.fontFamily?.replace(/["\\]/g, "");
  return `${own ? `"${own}", ` : ""}${BUNDLED_FONT}, "Symbols Nerd Font Mono", monospace`;
}

let engine: Promise<TerminalEngine> | null = null;

export function loadTerminalEngine(): Promise<TerminalEngine> {
  engine ??= load().catch((error: unknown) => {
    engine = null;
    throw error;
  });
  return engine;
}

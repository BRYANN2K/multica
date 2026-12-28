// The look of the person's own Ghostty: font, size, cursor and colours. Without
// Ghostty installed the terminal follows the app's theme.

import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { ForkTerminalAppearance, ForkTerminalColors } from "../../shared/fork-workbench";

const run = promisify(execFile);
const BINARY = "Ghostty.app/Contents/MacOS/ghostty";
const HEX = /^#[0-9a-f]{6}$/i;
const PALETTE = [
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
] as const satisfies readonly (keyof ForkTerminalColors)[];
const COLORS: Record<string, keyof ForkTerminalColors> = {
  background: "background",
  foreground: "foreground",
  "cursor-color": "cursor",
  "cursor-text": "cursorAccent",
  "selection-background": "selectionBackground",
  "selection-foreground": "selectionForeground",
};

/** Reads the output of `ghostty +show-config`, where themes are already resolved. */
export function parseGhosttyConfig(output: string): ForkTerminalAppearance {
  const appearance: ForkTerminalAppearance = { colors: {} };
  for (const line of output.split("\n")) {
    const at = line.indexOf("=");
    if (at < 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    const color = COLORS[key];
    if (color) {
      if (HEX.test(value)) appearance.colors[color] = value;
    } else if (key === "palette") {
      const [index, shade] = value.split("=").map((part) => part.trim());
      const name = PALETTE[Number(index)];
      if (name && shade && HEX.test(shade)) appearance.colors[name] = shade;
    } else if (key === "font-family") {
      // Later lines are fallbacks for characters the first font lacks.
      if (value) appearance.fontFamily ??= value.replace(/^"|"$/g, "");
    } else if (key === "font-size") {
      const size = Number(value);
      if (size >= 6 && size <= 60) appearance.fontSize = size;
    } else if (key === "cursor-style") {
      if (value === "block" || value === "bar" || value === "underline") appearance.cursorStyle = value;
    } else if (key === "cursor-style-blink") {
      if (value === "true" || value === "false") appearance.cursorBlink = value === "true";
    }
  }
  return appearance;
}

/** Read again each time the app starts drawing terminals, so a new theme shows after a reload. */
export async function readTerminalAppearance(): Promise<ForkTerminalAppearance | null> {
  for (const folder of ["/Applications", join(homedir(), "Applications")]) {
    try {
      const { stdout } = await run(join(folder, BINARY), ["+show-config"], { timeout: 4000 });
      const appearance = parseGhosttyConfig(stdout);
      if (appearance.colors.background && appearance.colors.foreground) return appearance;
    } catch {
      // Not installed here, or too old to answer.
    }
  }
  return null;
}

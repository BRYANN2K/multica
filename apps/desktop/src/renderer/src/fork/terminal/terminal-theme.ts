// xterm draws on its own canvas, so it is handed the app's colours by value.

import type { ITheme } from "@xterm/xterm";

const LIGHT: ITheme = {
  black: "#24292f", red: "#c4242f", green: "#1a7f37", yellow: "#8a5a00",
  blue: "#0a5fd1", magenta: "#8250df", cyan: "#1b7c83", white: "#6e7781",
  brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#2da44e", brightYellow: "#9a6700",
  brightBlue: "#218bff", brightMagenta: "#a475f9", brightCyan: "#3192aa", brightWhite: "#8c959f",
};

const DARK: ITheme = {
  black: "#3b3f46", red: "#ff7b72", green: "#56d364", yellow: "#e3b341",
  blue: "#79b8ff", magenta: "#d2a8ff", cyan: "#76e3ea", white: "#d5d9de",
  brightBlack: "#7d8590", brightRed: "#ffa198", brightGreen: "#7ee787", brightYellow: "#f2cc60",
  brightBlue: "#a5d6ff", brightMagenta: "#e2c5ff", brightCyan: "#b3f0ff", brightWhite: "#ffffff",
};

/** A colour token as something a canvas understands. */
function token(name: string): string {
  const probe = document.createElement("span");
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

export function terminalTheme(): ITheme {
  const dark = document.documentElement.classList.contains("dark");
  const background = token("--page-canvas");
  return {
    ...(dark ? DARK : LIGHT),
    background,
    foreground: token("--foreground"),
    cursor: token("--foreground"),
    cursorAccent: background,
    selectionBackground: dark ? "#ffffff33" : "#0a5fd133",
  };
}

export function terminalFont(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim() || "monospace";
}

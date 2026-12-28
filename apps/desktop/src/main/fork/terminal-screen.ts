// What a terminal shows right now, kept without a window by the same engine
// the tab draws with. A full-screen program repaints in place, so its raw
// output says nothing a reader could follow.

import type { Ghostty } from "ghostty-web";

export interface TerminalScreen {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  /** Answers to what the program asked its terminal, e.g. its colours. */
  takeReply: () => string | null;
  /** True while a full-screen program is in front. */
  isFullScreen: () => boolean;
  /** Arrow keys are encoded differently when a program asks for it. */
  usesApplicationCursor: () => boolean;
  text: () => string;
  free: () => void;
}

export interface ScreenColors {
  foreground?: string;
  background?: string;
}

const APPLICATION_CURSOR = 1;

let engine: Promise<Ghostty> | null = null;

async function startEngine(): Promise<Ghostty> {
  const { Ghostty } = await import("ghostty-web");
  // It resolves a fallback path against `self` before it looks at the copy it
  // carries, and Node has no `self`.
  const scope = globalThis as { self?: unknown };
  const missing = scope.self === undefined;
  if (missing) scope.self = { location: "file:///" };
  const loading = Ghostty.load();
  if (missing) delete scope.self;
  return loading;
}

const colorNumber = (color: string | undefined) => (color ? Number.parseInt(color.slice(1), 16) : undefined);

export async function openScreen(cols: number, rows: number, colors: ScreenColors = {}): Promise<TerminalScreen> {
  engine ??= startEngine();
  const ghostty = await engine;
  const terminal = ghostty.createTerminal(cols, rows, {
    scrollbackLimit: 0,
    fgColor: colorNumber(colors.foreground),
    bgColor: colorNumber(colors.background),
  });
  return {
    write: (data) => terminal.write(data),
    resize: (nextCols, nextRows) => terminal.resize(nextCols, nextRows),
    takeReply: () => {
      let reply = "";
      for (let part = terminal.readResponse(); part; part = terminal.readResponse()) reply += part;
      return reply || null;
    },
    isFullScreen: () => terminal.isAlternateScreen(),
    usesApplicationCursor: () => terminal.getMode(APPLICATION_CURSOR),
    text: () => {
      terminal.update();
      const cells = terminal.getViewport();
      const lines: string[] = [];
      for (let y = 0; y < terminal.rows; y += 1) {
        let line = "";
        for (let x = 0; x < terminal.cols; x += 1) {
          const cell = cells[y * terminal.cols + x];
          // The second half of a wide character has no width of its own.
          if (!cell || cell.width === 0) continue;
          if (!cell.codepoint) line += " ";
          else line += cell.grapheme_len > 0 ? terminal.getGraphemeString(y, x) : String.fromCodePoint(cell.codepoint);
        }
        lines.push(line.trimEnd());
      }
      return lines.join("\n").trimEnd();
    },
    free: () => terminal.free(),
  };
}

// Keys of the built-in browser. A web page has the keyboard to itself, so the
// main process listens in it for the keys any browser keeps, and sends the
// others to the shortcuts of the app.

import type { BrowserWindow, Event, Input, WebContents } from "electron";
import { FORK_BROWSER_KEY_EVENT, type ForkBrowserKey } from "../../shared/fork-workbench";

type KeyInput = Pick<Input, "type" | "key" | "meta" | "control" | "alt" | "shift">;

export function browserKey(input: KeyInput, platform: NodeJS.Platform = process.platform): ForkBrowserKey | null {
  if (input.type !== "keyDown") return null;
  const primary = platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
  if (input.key === "F5") return "reload";
  if (!primary || input.alt) return null;
  const key = input.key.toLowerCase();
  if (key === "r") return input.shift ? "reload-fresh" : "reload";
  if (input.shift) return null;
  if (key === "l") return "address";
  if (key === "f") return "find";
  return null;
}

/** Zoom keys belong to the page, which has a zoom of its own. */
const isZoom = ({ key }: KeyInput) => ["=", "+", "-", "_", "0"].includes(key);

/** Reloading means the page on screen, wherever the keyboard is. */
export function forwardReload(window: BrowserWindow, input: KeyInput): void {
  const key = browserKey(input);
  if (key === "reload" || key === "reload-fresh") window.webContents.send(FORK_BROWSER_KEY_EVENT, { key });
}

const typedByAgents = new WeakSet<WebContents>();

/** Keys an agent sends to a page are for the page alone, never for the app. */
export function typeAsAgent(guest: WebContents, type: () => void): void {
  typedByAgents.add(guest);
  try {
    // Electron tells about each key before `sendInputEvent` returns.
    type();
  } finally {
    typedByAgents.delete(guest);
  }
}

export function listenInPage(
  window: BrowserWindow,
  guest: WebContents,
  appShortcut: (event: Event, input: Input) => void,
): void {
  guest.on("before-input-event", (event, input) => {
    if (typedByAgents.has(guest)) return;
    const key = browserKey(input);
    if (!key) {
      if (!isZoom(input)) appShortcut(event, input);
      return;
    }
    event.preventDefault();
    if (input.isAutoRepeat) return;
    if (key === "address" || key === "find") window.webContents.focus();
    window.webContents.send(FORK_BROWSER_KEY_EVENT, { key });
  });
}

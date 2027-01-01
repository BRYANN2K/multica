// The Studio frame's top bar is taller: on macOS the traffic lights move down to
// stay in its middle.

import type { BrowserWindow, IpcMainEvent } from "electron";
import { MACOS_TRAFFIC_LIGHT_POSITIONS } from "../window-theme";

/** Half the 12 px the bar grew by, from 40 to 52. */
const LOWER = 6;

type TitleBarWindow = Pick<BrowserWindow, "isDestroyed" | "setWindowButtonPosition">;

export function setStudioTitleBar(window: TitleBarWindow, on: boolean, platform = process.platform): void {
  if (platform !== "darwin" || window.isDestroyed()) return;
  const { x, y } = MACOS_TRAFFIC_LIGHT_POSITIONS.main;
  window.setWindowButtonPosition({ x, y: on ? y + LOWER : y });
}

export function studioTitleBarHandler(windowOf: (event: IpcMainEvent) => TitleBarWindow | null) {
  return (event: IpcMainEvent, on: unknown) => {
    const window = windowOf(event);
    if (window && typeof on === "boolean") setStudioTitleBar(window, on);
  };
}

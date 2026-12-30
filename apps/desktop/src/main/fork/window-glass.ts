// The desktop seen through a main window. The page paints its own tint over
// the system's material, so the window itself must stay clear while it is on.
import type { BrowserWindow, IpcMainEvent } from "electron";

/** The material that lets the most of the desktop's colour through. */
const MATERIAL = "fullscreen-ui";
const CLEAR = "#00000000";

export type GlassWindow = Pick<BrowserWindow, "isDestroyed" | "setVibrancy" | "setBackgroundColor">;

const clear = new WeakSet<GlassWindow>();

/** What to paint under the page: nothing while the window is glass. */
export const groundOf = (window: GlassWindow, color: string): string => (clear.has(window) ? CLEAR : color);

/** Turns the glass on or off. Only macOS has the material. */
export function setWindowGlass(window: GlassWindow, on: boolean, color: string, platform = process.platform): void {
  if (platform !== "darwin" || window.isDestroyed() || clear.has(window) === on) return;
  if (on) clear.add(window);
  else clear.delete(window);
  window.setVibrancy(on ? MATERIAL : null);
  window.setBackgroundColor(groundOf(window, color));
}

/** Answers a page's request. */
export function windowGlassHandler(
  windowOf: (event: IpcMainEvent) => BrowserWindow | null,
  colorOf: () => string,
) {
  return (event: IpcMainEvent, on: unknown) => {
    const window = windowOf(event);
    if (window && typeof on === "boolean") setWindowGlass(window, on, colorOf());
  };
}

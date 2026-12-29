// Where a link goes. A click anywhere in the app opens the workbench browser,
// and so does a page that wants a new tab. Shift-click leaves for the default
// browser, as does any link the app has no tabs to show it in. Signing in to a
// service or paying goes through `openExternalSafely` instead: those pages come
// back to the app through the system.

import { BrowserWindow, ipcMain, type HandlerDetails, type WebContents, type WindowOpenHandlerResponse } from "electron";
import { FORK_LINK_OPEN_EVENT, FORK_LINK_READY, type ForkLink } from "../shared/fork-workbench";
import { isSafeExternalHttpUrl, openExternalSafely } from "./external-url";
import { openPageForAgent } from "./fork-browser-bridge";
import { forkSettings } from "./fork-settings";
import { personIsHere } from "./fork/page-front";

const DENY = { action: "deny" } as const;

/** Windows showing a workspace, so with tabs to open a link in. */
const ready = new Set<WebContents>();

let getMainWindow: () => BrowserWindow | null = () => null;

/** False when no window of the app can show it. */
function showInApp(host: WebContents | null, link: ForkLink): boolean {
  if (host && ready.has(host)) {
    host.send(FORK_LINK_OPEN_EVENT, link);
    return true;
  }
  // An issue in its own window has no tabs: its links go to the main one.
  const window = getMainWindow();
  if (!window || window.isDestroyed() || !ready.has(window.webContents)) return false;
  window.webContents.send(FORK_LINK_OPEN_EVENT, link);
  if (!link.background) window.show();
  return true;
}

type Click = Pick<HandlerDetails, "url" | "disposition" | "features">;

/** A page that gives its window a size wants a small one, usually to sign in. */
const wantsPopup = ({ disposition, features }: Click) =>
  disposition === "new-window" && /\b(width|height|popup)\b/.test(features);

/** A link clicked in the app itself. A page of the browser stays in it, whatever was chosen for the app's. */
export function openAppLink(host: WebContents, click: Click, inBrowser = false): { action: "deny" } {
  const { url, disposition } = click;
  const leaves = !inBrowser && forkSettings().links === "system";
  const shift = disposition === "new-window" && !wantsPopup(click);
  if (!isSafeExternalHttpUrl(url) || shift || leaves || !showInApp(host, { url, background: disposition === "background-tab" })) {
    void openExternalSafely(url);
  }
  return DENY;
}

/** A page of the workbench browser that opens another one. */
export function openPageLink(guest: WebContents, click: Click): WindowOpenHandlerResponse {
  const { url } = click;
  // An agent's click never puts anything in front of a person.
  if (openPageForAgent(guest, url)) return DENY;
  // Nor does what a page opens by itself while they are in another app.
  if (!personIsHere()) {
    if (isSafeExternalHttpUrl(url)) showInApp(guest.hostWebContents ?? guest, { url, background: true });
    return DENY;
  }
  if (!wantsPopup(click)) return openAppLink(guest.hostWebContents ?? guest, click, true);
  // The page talks to this window to learn who signed in, so it has to be a real
  // one. It lives in the session of the page that opened it, just as locked down.
  if (url !== "about:blank" && !isSafeExternalHttpUrl(url)) return DENY;
  const parent = BrowserWindow.fromWebContents(guest.hostWebContents ?? guest) ?? undefined;
  return {
    action: "allow",
    overrideBrowserWindowOptions: {
      parent,
      autoHideMenuBar: true,
      fullscreenable: false,
      webPreferences: {
        preload: undefined,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        contextIsolation: true,
      },
    },
  };
}

/** Follow what a page opens, and what its popups open in turn. */
export function followPageLinks(page: WebContents): void {
  page.setWindowOpenHandler((click) => openPageLink(page, click));
  page.on("did-create-window", (popup) => {
    // There is no address bar: the title says whose page asks for a password.
    const name = (title = popup.webContents.getTitle()) => {
      const host = URL.parse(popup.webContents.getURL())?.host;
      popup.setTitle([host, title].filter(Boolean).join(" · "));
    };
    popup.on("page-title-updated", (event, title) => {
      event.preventDefault();
      name(title);
    });
    popup.webContents.on("did-navigate", () => name());
    followPageLinks(popup.webContents);
  });
}

export function setupForkLinks(getWindow: () => BrowserWindow | null): void {
  getMainWindow = getWindow;
  ipcMain.on(FORK_LINK_READY, ({ sender }, on: boolean) => {
    if (!on) return void ready.delete(sender);
    if (ready.has(sender)) return;
    ready.add(sender);
    sender.once("destroyed", () => ready.delete(sender));
  });
}

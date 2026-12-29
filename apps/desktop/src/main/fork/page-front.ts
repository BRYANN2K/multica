// Nothing a page does brings the app in front of what a person is doing. A page
// may open a window or a dialog on its own, long after the click that led to it
// or while it loads, and macOS then puts the whole app forward.

import { BrowserWindow, type WebContents } from "electron";

export type DialogAnswer = (accepted: boolean, text: string) => void;
export interface DialogInfo {
  dialogType: string;
  messageText: string;
}
export type DialogListener = (info: DialogInfo, answer: DialogAnswer) => void;

/** What Electron emits to have a page's dialog drawn. It has no public name. */
export const RUN_DIALOG = "-run-dialog";

/** Whether a person is in the app. Only then can what a page does be their doing. */
export const personIsHere = (): boolean => BrowserWindow.getFocusedWindow() !== null;

const waiting = new WeakMap<WebContents, () => [DialogInfo, DialogAnswer]>();

/** Hold the dialogs of a page until a person comes back to its window. */
export function holdDialogs(page: WebContents): void {
  const system = page.listeners(RUN_DIALOG as never) as DialogListener[];
  page.removeAllListeners(RUN_DIALOG as never);
  const hold: DialogListener = (info, answer) => {
    const show = () => system.forEach((draw) => draw(info, answer));
    const window = BrowserWindow.fromWebContents(page.hostWebContents ?? page);
    if (!window || window.isFocused()) return show();
    const stop = () => {
      window.off("focus", back);
      waiting.delete(page);
    };
    const back = () => {
      stop();
      if (!page.isDestroyed()) show();
    };
    window.once("focus", back);
    page.once("destroyed", stop);
    waiting.set(page, () => {
      stop();
      return [info, answer];
    });
  };
  page.on(RUN_DIALOG as never, hold as never);
}

/** The dialog a page is held on, for an agent to answer instead of a person. */
export const takeHeldDialog = (page: WebContents): [DialogInfo, DialogAnswer] | undefined => waiting.get(page)?.();

// @vitest-environment node
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ window: null as unknown }));
vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => electron.window, getFocusedWindow: () => null },
}));

import { holdDialogs, RUN_DIALOG, takeHeldDialog } from "./page-front";

const info = { dialogType: "alert", messageText: "Saved" };

describe("the dialogs of a page", () => {
  let focused: boolean;
  let window: EventEmitter;
  let page: EventEmitter;
  const draw = vi.fn();
  const answer = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    focused = false;
    window = electron.window = Object.assign(new EventEmitter(), { isFocused: () => focused });
    page = Object.assign(new EventEmitter(), { hostWebContents: {}, isDestroyed: () => false });
    page.on(RUN_DIALOG, draw);
    holdDialogs(page as never);
  });

  it("show at once to a person who is there", () => {
    focused = true;
    page.emit(RUN_DIALOG, info, answer);
    expect(draw).toHaveBeenCalledWith(info, answer);
  });

  it("wait for a person who is in another app, and show once", () => {
    page.emit(RUN_DIALOG, info, answer);
    expect(draw).not.toHaveBeenCalled();
    window.emit("focus");
    window.emit("focus");
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("go to the agent that takes the page, and no longer to the person", () => {
    page.emit(RUN_DIALOG, info, answer);
    expect(takeHeldDialog(page as never)).toEqual([info, answer]);
    expect(takeHeldDialog(page as never)).toBeUndefined();
    window.emit("focus");
    expect(draw).not.toHaveBeenCalled();
  });

  it("are forgotten with the page", () => {
    page.emit(RUN_DIALOG, info, answer);
    page.emit("destroyed");
    window.emit("focus");
    expect(draw).not.toHaveBeenCalled();
  });
});

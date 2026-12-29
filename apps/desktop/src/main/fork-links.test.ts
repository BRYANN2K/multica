// @vitest-environment node
import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  openExternal: vi.fn(),
  on: new Map<string, (event: { sender: unknown }, value: unknown) => void>(),
  parent: { name: "window" },
  focused: true,
}));
const forAgent = vi.hoisted(() => vi.fn((_guest: unknown, _url: string) => false));

vi.mock("electron", () => ({
  shell: { openExternal: electron.openExternal },
  ipcMain: { on: (channel: string, handler: never) => electron.on.set(channel, handler) },
  BrowserWindow: { fromWebContents: () => electron.parent, getFocusedWindow: () => (electron.focused ? electron.parent : null) },
}));
const settings = vi.hoisted(() => ({ links: "app" }));
vi.mock("./fork-settings", () => ({ forkSettings: () => settings }));
vi.mock("./fork-browser-bridge", () => ({ openPageForAgent: forAgent }));

import { FORK_LINK_OPEN_EVENT, FORK_LINK_READY } from "../shared/fork-workbench";
import { openAppLink, openPageLink, setupForkLinks } from "./fork-links";

const contents = () => Object.assign(new EventEmitter(), { send: vi.fn() });
const click = (url: string, disposition = "foreground-tab", features = "") => ({ url, disposition, features }) as never;
const URL_A = "https://example.com/a";

describe("links", () => {
  let main: ReturnType<typeof contents>;
  const window = { isDestroyed: () => false, show: vi.fn(), webContents: null as unknown };

  beforeEach(() => {
    vi.clearAllMocks();
    forAgent.mockReturnValue(false);
    settings.links = "app";
    electron.focused = true;
    main = contents();
    window.webContents = main;
    setupForkLinks(() => window as never);
    electron.on.get(FORK_LINK_READY)!({ sender: main }, true);
  });

  it("opens in the app, behind on command-click", () => {
    expect(openAppLink(main as never, click(URL_A))).toEqual({ action: "deny" });
    openAppLink(main as never, click(URL_A, "background-tab"));
    expect(main.send.mock.calls).toEqual([
      [FORK_LINK_OPEN_EVENT, { url: URL_A, background: false }],
      [FORK_LINK_OPEN_EVENT, { url: URL_A, background: true }],
    ]);
    expect(electron.openExternal).not.toHaveBeenCalled();
  });

  it("leaves for the default browser on shift-click", () => {
    openAppLink(main as never, click(URL_A, "new-window"));
    expect(electron.openExternal).toHaveBeenCalledWith(URL_A);
    expect(main.send).not.toHaveBeenCalled();
  });

  it("leaves for the default browser when that was chosen, but not from a page", () => {
    settings.links = "system";
    openAppLink(main as never, click(URL_A));
    expect(electron.openExternal).toHaveBeenCalledWith(URL_A);
    expect(main.send).not.toHaveBeenCalled();
    openPageLink(Object.assign(contents(), { hostWebContents: main }) as never, click(URL_A));
    expect(main.send).toHaveBeenCalled();
  });

  it("uses the main window for a window without tabs", () => {
    openAppLink(contents() as never, click(URL_A));
    expect(main.send).toHaveBeenCalled();
    expect(window.show).toHaveBeenCalled();
  });

  it("falls back to the default browser before a workspace is open", () => {
    electron.on.get(FORK_LINK_READY)!({ sender: main }, false);
    openAppLink(main as never, click(URL_A));
    expect(electron.openExternal).toHaveBeenCalledWith(URL_A);
  });

  it("opens nothing but web pages", () => {
    openAppLink(main as never, click("file:///etc/hosts"));
    expect(main.send).not.toHaveBeenCalled();
    expect(electron.openExternal).not.toHaveBeenCalled();
  });

  describe("from a page", () => {
    const guest = () => Object.assign(contents(), { hostWebContents: main });

    it("gives a new tab", () => {
      expect(openPageLink(guest() as never, click(URL_A))).toEqual({ action: "deny" });
      expect(main.send).toHaveBeenCalledWith(FORK_LINK_OPEN_EVENT, { url: URL_A, background: false });
    });

    it("allows a small window to sign in, locked down like the page", () => {
      const answer = openPageLink(guest() as never, click(URL_A, "new-window", "width=500,height=600"));
      expect(answer).toMatchObject({
        action: "allow",
        overrideBrowserWindowOptions: {
          parent: electron.parent,
          webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, preload: undefined },
        },
      });
    });

    it("refuses a small window on anything but a web page", () => {
      const answer = openPageLink(guest() as never, click("file:///etc/hosts", "new-window", "width=500"));
      expect(answer).toEqual({ action: "deny" });
    });

    it("opens nothing in front of a person who is in another app", () => {
      electron.focused = false;
      const deny = { action: "deny" };
      expect(openPageLink(guest() as never, click(URL_A, "new-window", "width=500"))).toEqual(deny);
      expect(main.send).toHaveBeenCalledWith(FORK_LINK_OPEN_EVENT, { url: URL_A, background: true });
      main.send.mockClear();
      expect(openPageLink(guest() as never, click("about:blank", "new-window", "width=500"))).toEqual(deny);
      expect(main.send).not.toHaveBeenCalled();
      expect(window.show).not.toHaveBeenCalled();
    });

    it("never puts an agent's window in front of a person", () => {
      forAgent.mockReturnValue(true);
      const answer = openPageLink(guest() as never, click(URL_A, "new-window", "width=500"));
      expect(answer).toEqual({ action: "deny" });
      expect(main.send).not.toHaveBeenCalled();
    });
  });
});

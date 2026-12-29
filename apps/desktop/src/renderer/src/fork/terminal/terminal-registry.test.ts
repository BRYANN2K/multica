import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useTabStore } from "@/stores/tab-store";
import { useForkSettings } from "../shared/settings-store";
import { liveTerminal, onTerminalLeft } from "./terminal-registry";
import type { TerminalEngine } from "./terminal-engine";

const killTerminal = vi.fn(async () => ({ ok: true }));
let setState: (state: { termId: string; program: string; busy: boolean; driver: null }) => void = () => {};

vi.mock("ghostty-web", () => ({}));

/** Just enough of a screen to be opened and closed. */
class Part {
  options = {};
  loadAddon() {}
  attachCustomKeyEventHandler() {}
  onKey() {}
  onData() {}
  onResize() {}
  dispose() {}
}
const engine = {
  ghostty: { Terminal: Part, FitAddon: Part, SearchAddon: Part },
  options: {},
  theme: () => ({}),
} as unknown as TerminalEngine;

const left = vi.fn();
const settled = vi.fn();

function open(id: string, busy: boolean): string {
  const tab = useTabStore.getState().openTab(`/acme/terminal/${id}?target=local`, "", { activate: true });
  liveTerminal(id, { targetId: "local", label: "", cwd: "" }, engine);
  setState({ termId: id, program: busy ? "vim" : "zsh", busy, driver: null });
  return tab;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  window.desktopAPI = {
    ...window.desktopAPI,
    forkWorkbench: {
      killTerminal,
      onTerminalData: () => () => {},
      onTerminalExit: () => () => {},
      onTerminalState: (listener: typeof setState) => {
        setState = listener;
        return () => {};
      },
    },
  } as unknown as typeof window.desktopAPI;
  useForkSettings.setState({ terminalGraceSeconds: 30 });
  useTabStore.getState().switchWorkspace("acme");
  onTerminalLeft({ left, settled });
});
afterEach(() => void vi.useRealTimers());

it("stops an idle shell with its tab", () => {
  useTabStore.getState().closeTab(open("idle", false));
  expect(killTerminal).toHaveBeenCalledExactlyOnceWith("idle");
  expect(left).not.toHaveBeenCalled();
});

it("lets a running command go on for the delay, then stops it", () => {
  useTabStore.getState().closeTab(open("late", true));
  expect(left).toHaveBeenCalledExactlyOnceWith({
    id: "late",
    program: "vim",
    url: "/acme/terminal/late?target=local",
    seconds: 30,
  });
  vi.advanceTimersByTime(29_000);
  expect(killTerminal).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1_000);
  expect(killTerminal).toHaveBeenCalledExactlyOnceWith("late");
  expect(settled).toHaveBeenCalledExactlyOnceWith("late");
});

it("keeps the command when its tab comes back", () => {
  useTabStore.getState().closeTab(open("back", true));
  useTabStore.getState().reopenClosedTab();
  expect(settled).toHaveBeenCalledExactlyOnceWith("back");
  vi.advanceTimersByTime(60_000);
  expect(killTerminal).not.toHaveBeenCalled();
});

it("stops at once when that is the choice", () => {
  useForkSettings.setState({ terminalGraceSeconds: 0 });
  useTabStore.getState().closeTab(open("now", true));
  expect(killTerminal).toHaveBeenCalledExactlyOnceWith("now");
});

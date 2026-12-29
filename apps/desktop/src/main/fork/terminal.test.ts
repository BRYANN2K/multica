// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseGhosttyConfig } from "./terminal-appearance";
import { encodeKeys } from "./terminal-keys";
import { openScreen, type TerminalScreen } from "./terminal-screen";
import { plainText, TerminalSessions, trimBuffer, type PtyProcess } from "./terminal-sessions";
import { parseSshHosts, resolveTarget } from "./terminal-targets";

function setup() {
  const listeners = { data: (_: string) => {}, exit: (_: { exitCode: number }) => {} };
  const pty = {
    onData: (fn: (data: string) => void) => void (listeners.data = fn),
    onExit: (fn: (event: { exitCode: number }) => void) => void (listeners.exit = fn),
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
    process: "-zsh",
  } satisfies PtyProcess;
  const spawn = vi.fn((_file: string, _args: string[], _options: { cwd: string }) => pty);
  const onData = vi.fn();
  const onExit = vi.fn();
  const onState = vi.fn();
  const screen = {
    write: vi.fn(),
    resize: vi.fn(),
    takeReply: vi.fn((): string | null => null),
    isFullScreen: vi.fn(() => false),
    usesApplicationCursor: () => false,
    text: () => "the screen",
    free: vi.fn(),
  } satisfies TerminalScreen;
  const sessions = new TerminalSessions({
    spawn,
    resolveTarget: async (id) => (id === "gone" ? null : { label: "Mac", file: "/bin/zsh", args: ["-l"] }),
    onData,
    onExit,
    onState,
    openScreen: async () => screen,
  });
  return { sessions, pty, spawn, onData, onExit, onState, screen, listeners };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("TerminalSessions", () => {
  it("opens one process when two views ask at once", async () => {
    const { sessions, spawn } = setup();
    const request = { termId: "a", targetId: "local" };
    await Promise.all([sessions.spawn(request), sessions.spawn(request)]);
    await sessions.spawn(request);
    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it("numbers output so a replayed buffer is not drawn twice", async () => {
    const { sessions, onData, listeners } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    listeners.data("one ");
    listeners.data("two ");
    vi.advanceTimersByTime(20);
    expect(onData).toHaveBeenCalledExactlyOnceWith({ termId: "a", data: "one two ", seq: 1 });
    listeners.data("three");
    expect(sessions.snapshot("a")).toMatchObject({ buffer: "one two three", seq: 2, running: true });
  });

  it("reports the real exit code after the last output", async () => {
    const { sessions, onData, onExit, listeners } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    listeners.data("bye");
    listeners.exit({ exitCode: 3 });
    expect(onData.mock.invocationCallOrder[0]!).toBeLessThan(onExit.mock.invocationCallOrder[0]!);
    expect(sessions.snapshot("a")).toMatchObject({ running: false, exitCode: 3 });
    expect(sessions.write("a", "x")).toBe(false);
  });

  it("falls back to home when the folder is gone and says so when the target is", async () => {
    const { sessions, spawn } = setup();
    await sessions.spawn({ termId: "a", targetId: "local", cwd: "/no/such/folder" });
    expect(spawn.mock.calls[0]![2].cwd).not.toBe("/no/such/folder");
    expect(await sessions.spawn({ termId: "b", targetId: "gone" })).toMatchObject({ ok: false });
  });

  it("forces out a process that ignores the hangup", async () => {
    const { sessions, pty } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    sessions.kill("a");
    expect(pty.kill).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2500);
    expect(pty.kill).toHaveBeenLastCalledWith("SIGKILL");
    expect(sessions.snapshot("a").exists).toBe(false);
  });
});

describe("an agent at the keyboard", () => {
  it("stops while a person holds the terminal and goes on when it is handed back", async () => {
    const { sessions, pty, onState } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    expect(await sessions.agentWrite("a", "Burner", ["ls\r"])).toBe("sent");
    expect(onState).toHaveBeenLastCalledWith(
      expect.objectContaining({ termId: "a", driver: { name: "Burner", held: false } }),
    );

    sessions.hold("a", true);
    expect(await sessions.agentWrite("a", "Burner", ["rm\r"])).toBe("held");
    expect(pty.write).toHaveBeenCalledExactlyOnceWith("ls\r");
    expect(sessions.write("a", "me")).toBe(true);

    sessions.hold("a", false);
    expect(await sessions.agentWrite("a", "Burner", ["pwd\r"])).toBe("sent");
  });

  it("stops between two keys when the person takes over", async () => {
    const { sessions, pty } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    const typing = sessions.agentWrite("a", "Burner", ["1", "2", "3"]);
    sessions.hold("a", true);
    await vi.advanceTimersByTimeAsync(200);
    expect(await typing).toBe("held");
    expect(pty.write).toHaveBeenCalledExactlyOnceWith("1");
  });

  it("leaves the keyboard after a long silence", async () => {
    const { sessions } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    sessions.touch("a", "Burner");
    vi.advanceTimersByTime(9 * 60_000);
    sessions.keepDriver("a");
    vi.advanceTimersByTime(9 * 60_000);
    expect(sessions.snapshot("a").driver).toEqual({ name: "Burner", held: false });
    vi.advanceTimersByTime(2 * 60_000);
    expect(sessions.snapshot("a").driver).toBeNull();
  });

  it("names the program in front", async () => {
    const { sessions, onState, listeners } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    listeners.data("$ ");
    vi.advanceTimersByTime(500);
    expect(onState).toHaveBeenCalledExactlyOnceWith({ termId: "a", program: "zsh", busy: false, driver: null });
  });

  it("is busy while something runs in front of the shell", async () => {
    const { sessions, pty, listeners } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    const print = (program: string) => {
      Object.assign(pty, { process: program });
      listeners.data("x");
      vi.advanceTimersByTime(500);
      return sessions.snapshot("a").busy;
    };
    expect(print("-zsh")).toBe(false);
    expect(print("vim")).toBe(true);
    expect(print("/bin/zsh")).toBe(false);
  });

  it("answers the program only until a tab does", async () => {
    const { sessions, pty, screen, listeners } = setup();
    screen.takeReply.mockReturnValue("reply");
    await sessions.spawn({ termId: "a", targetId: "local" });
    listeners.data("question");
    sessions.snapshot("a", true);
    expect(pty.write).toHaveBeenCalledExactlyOnceWith("reply");
    listeners.data("question");
    vi.advanceTimersByTime(20);
    expect(pty.write).toHaveBeenCalledTimes(1);
  });

  it("reads the screen of a full-screen program and the output of a shell", async () => {
    const { sessions, screen, listeners } = setup();
    await sessions.spawn({ termId: "a", targetId: "local" });
    listeners.data("\x1b[32mdone\x1b[0m\r\n");
    expect(sessions.readable("a")).toEqual({ text: "done", isScreen: false });
    screen.isFullScreen.mockReturnValue(true);
    expect(sessions.readable("a")).toEqual({ text: "the screen", isScreen: true });
    expect(sessions.readable("b")).toBeNull();
  });
});

describe("the Ghostty engine without a window", () => {
  it("draws a full-screen program and answers it", async () => {
    vi.useRealTimers();
    const screen = await openScreen(20, 4, { foreground: "#edecee", background: "#0f0f0f" });
    screen.write("shell\r\n\x1b[?1049h\x1b[H┌─┐ 日本\x1b[2;1Hrow\x1b[1;5H\x1b[31mX");
    expect(screen.isFullScreen()).toBe(true);
    expect(screen.text()).toBe("┌─┐ X 本\nrow");
    screen.write("\x1b[?1h\x1b]11;?\x07");
    expect(screen.usesApplicationCursor()).toBe(true);
    expect(screen.takeReply()).toContain("rgb:0f0f/0f0f/0f0f");
    expect(screen.takeReply()).toBeNull();
    screen.write("\x1b[?1049l");
    expect(screen.text()).toBe("shell");
    screen.free();
  });
});

describe("keys and looks", () => {
  it("encodes named keys the way the program asked", () => {
    expect(encodeKeys(["Down", "enter", "ctrl-c", "q"], false)).toEqual(["\x1b[B", "\r", "\x03", "q"]);
    expect(encodeKeys(["up"], true)).toEqual(["\x1bOA"]);
    expect(encodeKeys(["enter", "nonsense"], false)).toBeNull();
  });

  it("takes the look from Ghostty and ignores what it cannot use", () => {
    const output = [
      "font-family = Iosevka Term",
      "font-family = Other",
      "font-size = 14",
      "background = #0f0f0f",
      "foreground = #edecee",
      "cursor-color = cell-foreground",
      "cursor-style = bar",
      "palette = 1=#ff6767",
      "palette = 200=#ffffff",
    ].join("\n");
    expect(parseGhosttyConfig(output)).toEqual({
      fontFamily: "Iosevka Term",
      fontSize: 14,
      cursorStyle: "bar",
      colors: { background: "#0f0f0f", foreground: "#edecee", red: "#ff6767" },
    });
  });
});

describe("output", () => {
  it("reads like the screen: no escapes, progress bars once", () => {
    expect(plainText("\x1b[1;32mok\x1b[0m\r\n")).toBe("ok\n");
    expect(plainText("10%\r50%\r100%\r\ndone")).toBe("100%\ndone");
    expect(plainText("\x1b]0;title\x07prompt$ lx\bs")).toBe("prompt$ ls");
  });

  it("trims at a line break", () => {
    expect(trimBuffer("aaaa\nbbbb\ncccc", 7)).toBe("cccc");
    expect(trimBuffer("short", 10)).toBe("short");
  });
});

describe("targets", () => {
  it("keeps only hosts a person connects to", () => {
    expect(parseSshHosts("Host github.com\nHost web db-1\n  HostName x\nHost *.internal\nHost -oProxy")).toEqual([
      "web",
      "db-1",
    ]);
  });

  it("never lets a target id become an option", async () => {
    expect(await resolveTarget("ssh:-oProxyCommand=evil")).toBeNull();
    expect(await resolveTarget("ssh:web")).toMatchObject({ file: "ssh", args: ["web"] });
  });
});

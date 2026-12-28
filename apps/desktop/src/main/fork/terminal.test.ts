// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  } satisfies PtyProcess;
  const spawn = vi.fn((_file: string, _args: string[], _options: { cwd: string }) => pty);
  const onData = vi.fn();
  const onExit = vi.fn();
  const sessions = new TerminalSessions({
    spawn,
    resolveTarget: async (id) => (id === "gone" ? null : { label: "Mac", file: "/bin/zsh", args: ["-l"] }),
    onData,
    onExit,
  });
  return { sessions, pty, spawn, onData, onExit, listeners };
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

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PageDrivers } from "./browser-drivers";
import { parseKey } from "./browser-keys";

describe("parseKey", () => {
  it("knows named keys and their short names", () => {
    expect(parseKey("Enter")).toEqual({ keyCode: "Enter", modifiers: [], text: "\r" });
    expect(parseKey("esc")).toEqual({ keyCode: "Escape", modifiers: [] });
    expect(parseKey("ArrowDown")).toEqual(parseKey("down"));
    expect(parseKey("f5")).toEqual({ keyCode: "F5", modifiers: [] });
  });

  it("writes text only when no shortcut is held", () => {
    expect(parseKey("a")).toEqual({ keyCode: "a", modifiers: [], text: "a" });
    expect(parseKey("Shift+a")).toMatchObject({ text: "A" });
    expect(parseKey("Control+a")).toEqual({ keyCode: "a", modifiers: ["control"] });
  });

  it("names the edit behind a macOS shortcut", () => {
    expect(parseKey("Meta+a")).toMatchObject({ edit: "selectAll" });
    expect(parseKey("Meta+Shift+a")).not.toHaveProperty("edit");
  });

  it("takes a plus sign as a key and refuses what is not one", () => {
    expect(parseKey("+")).toMatchObject({ text: "+" });
    expect(parseKey("Shift++")).toMatchObject({ keyCode: "+", modifiers: ["shift"] });
    expect(parseKey("Hyper+a")).toBeNull();
    expect(parseKey("Entrée")).toBeNull();
  });
});

describe("PageDrivers", () => {
  const skippy = { agent: "Skippy", run: "run-1" };
  const other = { agent: "Skippy", run: "run-2" };
  const setup = () => {
    const onDriver = vi.fn();
    return { drivers: new PageDrivers(onDriver), onDriver };
  };
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("knows whose click opens a page, until a person takes it", () => {
    const { drivers } = setup();
    expect(drivers.callerOf("a")).toBeNull();
    drivers.opened("a", skippy);
    expect(drivers.callerOf("a")).toEqual(skippy);
    drivers.hold("a", true);
    expect(drivers.callerOf("a")).toBeNull();
  });

  it("keeps two runs of one agent on their own pages", () => {
    const { drivers } = setup();
    drivers.opened("a", skippy);
    drivers.opened("b", other);
    vi.advanceTimersByTime(5);
    drivers.use("a", skippy);
    expect(drivers.pageOf("run-1")).toBe("a");
    expect(drivers.pageOf("run-2")).toBe("b");
    expect(drivers.pageOf("run-3")).toBeNull();
  });

  it("makes the agent wait while a person has the page", () => {
    const { drivers, onDriver } = setup();
    drivers.opened("a", skippy);
    drivers.hold("a", true);
    expect(drivers.use("a", skippy)).toBe(false);
    expect(drivers.isHeld("a")).toBe(true);
    drivers.hold("a", false);
    expect(drivers.use("a", skippy)).toBe(true);
    expect(onDriver.mock.calls.map(([, driver]) => driver?.held)).toEqual([false, true, false]);
  });

  it("never closes a page a person opened or took", () => {
    const { drivers } = setup();
    drivers.use("theirs", skippy);
    expect(drivers.mayClose("theirs")).toBe(false);
    drivers.opened("taken", skippy);
    drivers.hold("taken", true);
    drivers.opened("left", skippy);
    drivers.opened("watched", skippy);
    vi.advanceTimersByTime(31 * 60_000);
    expect(drivers.sweep("watched")).toEqual(["left"]);
  });

  it("lets go of a page the agent stopped using", () => {
    const { drivers, onDriver } = setup();
    drivers.opened("a", skippy);
    vi.advanceTimersByTime(11 * 60_000);
    expect(drivers.sweep(null)).toEqual([]);
    expect(onDriver).toHaveBeenLastCalledWith("a", null);
  });

  it("leaves callers without a name alone", () => {
    const { drivers, onDriver } = setup();
    expect(drivers.use("a", { agent: "", run: "" })).toBe(true);
    expect(onDriver).not.toHaveBeenCalled();
  });
});

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { showTabOf } from "./land-on-comment";
import { useTaskView } from "./task-view";

function page() {
  const container = document.createElement("div");
  const pane = document.createElement("div");
  pane.dataset.taskTab = "activity";
  pane.hidden = true;
  pane.append(document.createElement("p"));
  container.append(pane);
  return { container, pane, line: pane.firstElementChild! };
}

const open = (placeKey: string, over: Partial<Parameters<typeof useTaskView>[0]> = {}) =>
  renderHook(() => useTaskView({ on: true, placeKey, container: null, linked: false, hasCriteria: true, ...over }));

describe("task tabs", () => {
  it("opens on the criteria, the request without any, the exchanges for a comment link", () => {
    expect(open("a").result.current.tab).toBe("criteria");
    expect(open("b", { hasCriteria: false }).result.current.tab).toBe("request");
    expect(open("c", { linked: true }).result.current.tab).toBe("activity");
  });

  it("keeps the picked tab of each task", () => {
    const first = open("d");
    act(() => first.result.current.select("runs"));
    first.unmount();
    expect(open("d").result.current.tab).toBe("runs");
    expect(open("e").result.current.tab).toBe("criteria");
  });

  it("brings in front the tab a jump lands in", () => {
    const { container, pane, line } = page();
    const view = open("f", { container });
    act(() => void expect(showTabOf(line)).toBe(true));
    expect(view.result.current.tab).toBe("activity");
    pane.hidden = false;
    expect(showTabOf(line)).toBe(false);
    expect(showTabOf(null)).toBe(false);
  });
});

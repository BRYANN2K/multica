import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import type { StudioSide } from "@multica/core/window";
import { renderWithI18n } from "../../test/i18n";
import { TaskSplit } from "./split";

const mount = (side: StudioSide = "split") => {
  const onSide = vi.fn();
  const onWidth = vi.fn();
  const view = renderWithI18n(
    <TaskSplit side={side} onSide={onSide} width={undefined} onWidth={onWidth} chat={<textarea aria-label="draft" />} view={<p>the view</p>} />,
  );
  return { ...view, onSide, onWidth };
};
const room = (width: number) => {
  const box = document.querySelector<HTMLElement>("[data-slot=task-split]")!;
  Object.defineProperty(box, "clientWidth", { value: width, configurable: true });
  return box;
};
const drag = (to: number) => {
  const line = screen.getByRole("separator");
  fireEvent.pointerDown(line, { button: 0, pointerId: 1, clientX: 400 });
  fireEvent.pointerMove(line, { pointerId: 1, clientX: to });
  fireEvent.pointerUp(line, { pointerId: 1, clientX: to });
};

describe("chat and view side by side", () => {
  it("moves the line, and folds the side it is dragged onto", () => {
    const { onSide, onWidth } = mount();
    room(1200);
    drag(520);
    expect(onWidth).toHaveBeenLastCalledWith(520);
    drag(1100);
    expect(onSide).toHaveBeenLastCalledWith("chat");
    drag(60);
    expect(onSide).toHaveBeenLastCalledWith("view");
    expect(onWidth).toHaveBeenCalledTimes(1);
  });

  it("leaves both sides room, and goes back to the usual width", () => {
    const { onWidth } = mount();
    room(1200);
    drag(230);
    expect(onWidth).toHaveBeenLastCalledWith(300);
    drag(930);
    expect(onWidth).toHaveBeenLastCalledWith(840);
    fireEvent.doubleClick(screen.getByRole("separator"));
    expect(onWidth).toHaveBeenLastCalledWith(undefined);
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowRight" });
    expect(onWidth).toHaveBeenCalledTimes(4);
  });

  it("keeps what is typed when a side folds", () => {
    const { rerender, onSide, onWidth } = mount();
    const draft = screen.getByLabelText<HTMLTextAreaElement>("draft");
    fireEvent.change(draft, { target: { value: "half a sentence" } });
    for (const side of ["view", "chat", "split"] as const) {
      rerender(
        <TaskSplit side={side} onSide={onSide} width={undefined} onWidth={onWidth} chat={<textarea aria-label="draft" />} view={<p>the view</p>} />,
      );
      expect(document.querySelector("textarea")).toBe(draft);
    }
    expect(draft.value).toBe("half a sentence");
  });
});

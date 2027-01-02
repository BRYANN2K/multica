// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n } from "../test/i18n";
import { MergeButton } from "./merge-button";
import type { TrainMerge } from "./use-train-merge";

const merge = (more: Partial<TrainMerge> = {}): TrainMerge => ({ offered: true, ready: true, busy: false, hold: true, note: null, failed: false, target: "dev", merge: vi.fn(), ...more });
afterEach(cleanup);

it("says what it does and is still held", () => {
  const one = merge();
  renderWithI18n(<MergeButton merge={one} label="Promote to prod" />);
  const button = screen.getByRole("button", { name: "Promote to prod" });
  expect(button.title).toBe("Press and hold.");
  fireEvent.pointerDown(button, { button: 0 });
  fireEvent.pointerUp(button);
  expect(one.merge).not.toHaveBeenCalled();
});

it("names the hold alone where nothing says what it merges into", () => {
  renderWithI18n(<MergeButton merge={merge()} />);
  expect(screen.getByRole("button", { name: "Hold to merge" })).toBeDefined();
});

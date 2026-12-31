import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useGradual } from "./use-gradual";

afterEach(() => vi.useRealTimers());

it("asks for nothing at first, then a few more than have finished", () => {
  vi.useFakeTimers();
  const hook = renderHook(({ finished }) => useGradual(finished, 1000, 4), { initialProps: { finished: 0 } });
  expect(hook.result.current).toBe(0);
  act(() => void vi.advanceTimersByTime(1000));
  expect(hook.result.current).toBe(4);
  hook.rerender({ finished: 3 });
  expect(hook.result.current).toBe(7);
});

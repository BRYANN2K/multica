// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { beatPlace, onPlaceBeat, setPlaceOrder, usePlaceStore } from "./place-store";

describe("place store", () => {
  it("takes the order of the mode in front", () => {
    for (const order of ["tasks", "review", "pilot", "chat", "home"] as const) {
      setPlaceOrder(order);
      expect(usePlaceStore.getState().order).toBe(order);
    }
  });

  it("hands each wave to who draws, and keeps none", () => {
    beatPlace({ kind: "step" });
    const listener = vi.fn();
    const stop = onPlaceBeat(listener);
    expect(listener).not.toHaveBeenCalled();
    beatPlace({ kind: "fail", lane: "run-1" });
    expect(listener).toHaveBeenCalledWith({ kind: "fail", lane: "run-1" });
    stop();
    beatPlace({ kind: "step" });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

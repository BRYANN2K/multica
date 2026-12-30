// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const points = new Float32Array([1, 2, 3]);
const built = vi.fn();
vi.mock("./place", () => ({
  *buildPlace() {
    built();
    yield;
    return points;
  },
}));

beforeEach(() => {
  vi.resetModules();
  built.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("loadPlace", () => {
  it("builds once per session, without a worker when there is none", async () => {
    vi.stubGlobal("Worker", undefined);
    const { loadPlace } = await import("./load-place");
    const [first, second] = await Promise.all([loadPlace(), loadPlace()]);
    expect(first).toBe(points);
    expect(second).toBe(points);
    expect(await loadPlace()).toBe(points);
    expect(built).toHaveBeenCalledTimes(1);
  });

  it("builds it here when the worker does not start", async () => {
    const terminate = vi.fn();
    vi.stubGlobal(
      "Worker",
      class {
        onmessage: unknown = null;
        onerror: ((event: { message: string }) => void) | null = null;
        terminate = terminate;
        constructor() {
          setTimeout(() => this.onerror?.({ message: "refused" }));
        }
      },
    );
    const { loadPlace } = await import("./load-place");
    expect(await loadPlace()).toBe(points);
    expect(terminate).toHaveBeenCalled();
  });
});

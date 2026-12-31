import { afterEach, describe, expect, it, vi } from "vitest";
import { opaqueColor } from "./opaque-color";

/** A one-pixel canvas that blends `rgba(r, g, b, a)` the way a real one does. */
function pixelContext() {
  let pixel = [0, 0, 0, 0];
  return {
    fillStyle: "#000",
    fillRect() {
      const values = this.fillStyle.match(/[\d.]+/g)?.map(Number);
      if (!values) return;
      const [r = 0, g = 0, b = 0, a = 1] = values;
      const under = pixel[3] ?? 0;
      const alpha = a + under * (1 - a);
      const blend = (front: number, back: number) =>
        alpha ? (front * a + back * under * (1 - a)) / alpha : 0;
      pixel = [blend(r, pixel[0]!), blend(g, pixel[1]!), blend(b, pixel[2]!), alpha];
    },
    getImageData: () => ({ data: pixel.map(Math.round) }),
  };
}

function withCanvas(context: unknown) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
}

afterEach(() => vi.restoreAllMocks());

describe("opaqueColor", () => {
  it("paints a see-through color over what stands behind it", () => {
    withCanvas(pixelContext());
    expect(
      opaqueColor(["rgb(0, 0, 0)", "rgb(20, 20, 24)", "rgba(255, 255, 255, 0.06)"], "x", document),
    ).toBe("rgb(34, 34, 38)");
  });

  it("keeps a solid color as it is", () => {
    withCanvas(pixelContext());
    expect(opaqueColor(["rgb(255, 255, 255)", "rgb(40, 41, 42)"], "x", document)).toBe(
      "rgb(40, 41, 42)",
    );
  });

  it("answers the fallback without a canvas", () => {
    withCanvas(null);
    expect(opaqueColor(["rgb(1, 2, 3)"], "rgb(9, 9, 9)", document)).toBe("rgb(9, 9, 9)");
  });
});

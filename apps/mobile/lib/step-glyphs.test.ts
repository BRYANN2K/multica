import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { STEP_GLYPHS } from "@/components/ui/step-glyphs";

const shared = readFileSync(path.resolve(__dirname, "../../../packages/ui/icons/glyphs.ts"), "utf8");

describe("step drawings copied from the shared icons", () => {
  it("has every name a status can carry", () => {
    expect(Object.keys(STEP_GLYPHS)).toHaveLength(60);
  });

  it("draws each path exactly as web and desktop do", () => {
    const stale = Object.entries(STEP_GLYPHS).flatMap(([name, node]) =>
      node.some(([, attrs]) => attrs.d !== undefined && !shared.includes(`"d":"${attrs.d}"`)) ? [name] : [],
    );
    expect(stale).toEqual([]);
  });
});

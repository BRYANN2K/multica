// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ProjectResource } from "../types";
import { canvasLink, normalizeCanvasUrl, parseCanvasLocation, selectProjectCanvas } from "./index";

const CANVAS = "https://design.example.com:8443/c/ab-C_1";

describe("normalizeCanvasUrl", () => {
  it("keeps origin, id and a non-default port", () => {
    expect(normalizeCanvasUrl(` ${CANVAS}?frame=f1#x `)).toBe(CANVAS);
    expect(normalizeCanvasUrl("HTTPS://Design.Example.com:443/c/a_b-c/")).toBe("https://design.example.com/c/a_b-c");
    expect(normalizeCanvasUrl("http://example.com:443/c/a")).toBe("http://example.com:443/c/a");
  });

  it.each([
    "",
    "not a url",
    "ftp://example.com/c/a",
    "https://user:pw@example.com/c/a",
    "https://example.com/",
    "https://example.com/c/",
    "https://example.com/c/a/proto",
    "https://example.com/c/a%20b",
    "https://example.com/x/c/a",
  ])("rejects %j", (value) => {
    expect(normalizeCanvasUrl(value)).toBeNull();
  });
});

describe("parseCanvasLocation", () => {
  it("reads the canvas, frame and element", () => {
    expect(parseCanvasLocation(`${CANVAS}?frame=f-1_a&element=e_2-b`, CANVAS)).toEqual({
      canvasId: "ab-C_1",
      frameId: "f-1_a",
      elementId: "e_2-b",
    });
  });

  it("ignores an element without a frame", () => {
    expect(parseCanvasLocation(`${CANVAS}?element=e1`, CANVAS)).toEqual({ canvasId: "ab-C_1" });
  });

  it("returns another canvas of the same origin with its own id", () => {
    expect(parseCanvasLocation("https://design.example.com:8443/c/other", CANVAS)).toEqual({ canvasId: "other" });
  });

  it.each([
    "https://other.example.com:8443/c/ab-C_1",
    "https://design.example.com/c/ab-C_1",
    "http://design.example.com:8443/c/ab-C_1",
    `${CANVAS}/proto`,
    `${CANVAS}?frame=`,
    `${CANVAS}?frame=a%2Fb`,
    `${CANVAS}?frame=f1&element=a.b`,
    "garbage",
  ])("gives null for %j", (current) => {
    expect(parseCanvasLocation(current, CANVAS)).toBeNull();
  });

  it("gives null when the canvas address itself is invalid", () => {
    expect(parseCanvasLocation(CANVAS, "garbage")).toBeNull();
  });
});

describe("canvasLink", () => {
  it.each([
    { canvasId: "ab-C_1" },
    { canvasId: "ab-C_1", frameId: "f-1" },
    { canvasId: "other_2", frameId: "f_1", elementId: "e-2" },
  ])("round trips %o", (location) => {
    const link = canvasLink(CANVAS, location);
    expect(parseCanvasLocation(link!, CANVAS)).toEqual(location);
    expect(canvasLink(CANVAS, parseCanvasLocation(link!, CANVAS)!)).toBe(link);
  });

  it("refuses an id that would change the address", () => {
    expect(canvasLink(CANVAS, { canvasId: "../x" })).toBeNull();
    expect(canvasLink("garbage", { canvasId: "a" })).toBeNull();
  });
});

describe("selectProjectCanvas", () => {
  const resource = (id: string, position: number, workflowId?: string, type = "design_canvas") =>
    ({
      id,
      position,
      resource_type: type,
      resource_ref: { url: CANVAS, ...(workflowId ? { workflow_id: workflowId } : {}) },
    }) as unknown as ProjectResource;

  const resources = [
    resource("repo", 0, undefined, "github_repo"),
    resource("shared", 2),
    resource("late", 5, "w1"),
    resource("early", 3, "w1"),
  ];

  it("picks the workflow's first canvas by position, else the unassigned one", () => {
    expect(selectProjectCanvas(resources, "w1")?.id).toBe("early");
    expect(selectProjectCanvas(resources, "w2")?.id).toBe("shared");
    expect(selectProjectCanvas(resources, null)?.id).toBe("shared");
  });

  it("does not show another studio's canvas", () => {
    expect(selectProjectCanvas([resource("a", 0, "w1")], "w2")).toBeNull();
  });
});

// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createGlide, glidingElements } from "./box-glide";

const places = new Map<Element, { left: number; top: number; width: number; height: number }>();

function part(stage: Element, overlay?: string) {
  const element = document.createElement("div");
  if (overlay) element.setAttribute("data-first-overlay", overlay);
  element.getBoundingClientRect = () => {
    const at = places.get(element)!;
    return { ...at, right: at.left + at.width, bottom: at.top + at.height } as DOMRect;
  };
  const cancel = vi.fn();
  const animate = vi.fn((_frames: Keyframe[]) => ({ cancel }));
  element.animate = animate as never;
  stage.append(element);
  return { element, animate, cancel, from: () => animate.mock.lastCall?.[0][0] };
}

afterEach(() => {
  places.clear();
  document.body.replaceChildren();
});

describe("the box's glide", () => {
  const set = () => {
    const stage = document.body.appendChild(document.createElement("div"));
    const box = part(stage);
    const words = part(stage, "hero");
    const place = part(stage, "scene");
    places.set(box.element, { left: 100, top: 400, width: 600, height: 100 });
    places.set(words.element, { left: 0, top: 200, width: 800, height: 100 });
    places.set(place.element, { left: 0, top: 0, width: 800, height: 800 });
    return { stage, box, words, place };
  };

  it("moves the box from where its middle and edge were, whatever its new width", () => {
    const { stage, box } = set();
    const glide = createGlide();
    glide(stage, null);
    places.set(box.element, { left: 300, top: 600, width: 400, height: 100 });
    glide(stage, { duration: 260, anchor: "top" });
    expect(box.from()).toEqual({ transform: "translate(-100px, -200px)" });
  });

  it("lets a box that grew upwards keep its foot, and the words only follow sideways", () => {
    const { stage, box, words, place } = set();
    const glide = createGlide();
    glide(stage, null);
    places.set(box.element, { left: 100, top: 300, width: 600, height: 200 });
    places.set(words.element, { left: 120, top: 50, width: 800, height: 100 });
    glide(stage, { duration: 260, anchor: "bottom" });
    expect(box.animate).not.toHaveBeenCalled();
    expect(words.from()).toEqual({ transform: "translate(-120px, 0px)" });
    expect(place.animate).not.toHaveBeenCalled();
    expect(glidingElements(stage)).toEqual([box.element, words.element]);
  });

  it("moves once for one change, and only takes note when not asked to move", () => {
    const { stage, box } = set();
    const glide = createGlide();
    glide(stage, null);
    places.set(box.element, { left: 200, top: 400, width: 600, height: 100 });
    glide(stage, { duration: 260, anchor: "top" });
    glide(stage, { duration: 260, anchor: "top" });
    expect(box.animate).toHaveBeenCalledTimes(1);
    places.set(box.element, { left: 0, top: 400, width: 600, height: 100 });
    glide(stage, null);
    expect(box.animate).toHaveBeenCalledTimes(1);
  });
});

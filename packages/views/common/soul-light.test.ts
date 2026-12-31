// @vitest-environment node

import { describe, expect, it } from "vitest";
import { lightKey, lightOf, randomLight, soulStateOf, storedLight } from "./soul-light";
import { letterHashOf, soulShape } from "./soul-shape";

describe("lightOf", () => {
  it("takes everything from the name when nothing was chosen", () => {
    expect(lightOf({ name: "Ada" })).toEqual({ letters: "Ada", seed: 0, weave: null, hue: letterHashOf("Ada") % 360 });
    expect(lightOf({ name: "Ada", light: null })).toEqual(lightOf({ name: "Ada" }));
  });

  it("keeps each chosen field and fills the others from the letters", () => {
    expect(lightOf({ name: "Ada", light: { letters: "Zed" } })).toEqual(lightOf({ name: "Zed" }));
    expect(lightOf({ name: "Ada", light: { seed: 420, weave: 0, hue: 0 } })).toEqual({ letters: "Ada", seed: 420, weave: 0, hue: 0 });
  });

  it("treats values out of bounds as absent", () => {
    expect(lightOf({ name: "Ada", light: { letters: "  ", seed: 10000, weave: 5, hue: -1 } })).toEqual(lightOf({ name: "Ada" }));
  });

  it("cuts the letters at 24 characters as a reader counts them", () => {
    expect(lightOf({ name: "Ada", light: { letters: "é".repeat(30) } }).letters).toBe("é".repeat(24));
  });
});

describe("a chosen body", () => {
  it("is the letters' own at seed 0 and another one otherwise", () => {
    expect(soulShape("Ada", 0)).toEqual(soulShape("Ada"));
    expect(soulShape("Ada", 7)).not.toEqual(soulShape("Ada"));
    expect(soulShape("Ada", 0, 0)).not.toEqual(soulShape("Ada", 0, 1));
  });
});

describe("stored lights", () => {
  it("stores nothing for a light that sets nothing", () => {
    expect(storedLight({ letters: "", seed: undefined, picture: false })).toBeNull();
    expect(storedLight({ hue: 0, weave: 0 })).toEqual({ hue: 0, weave: 0 });
  });

  it("compares lights as they are stored", () => {
    expect(lightKey({ letters: "Ada " })).toBe(lightKey({ letters: "Ada", picture: false }));
    expect(lightKey(null)).toBe(lightKey({}));
    expect(lightKey({ hue: 0 })).not.toBe(lightKey({}));
  });

  it("draws a random body within bounds and keeps the letters", () => {
    expect(randomLight({ letters: "Ada" }, () => 0)).toEqual({ letters: "Ada", seed: 1, weave: 0, hue: 0 });
    expect(randomLight({}, () => 0.999999)).toEqual({ seed: 9999, weave: 4, hue: 359 });
  });
});

describe("soulStateOf", () => {
  it.each([
    [{}, "rest"],
    [{ archived: true, availability: "online" as const }, "asleep"],
    [{ unbound: true }, "asleep"],
    [{ availability: "offline" as const, workload: "queued" as const }, "offline"],
    [{ outOfQuota: true, workload: "working" as const }, "quota"],
    [{ workload: "working" as const }, "thinking"],
    [{ workload: "queued" as const }, "waiting"],
  ])("reads %j as %s", (from, state) => {
    expect(soulStateOf(from)).toBe(state);
  });
});

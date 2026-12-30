import { expect, it } from "vitest";
import { readDisk } from "./disk";

it("reads the room left as a percentage, and nothing where there is no disk", async () => {
  const { name, freePercent } = await readDisk();
  expect(name).not.toBe("");
  expect(freePercent).toBeGreaterThan(0);
  expect(freePercent).toBeLessThanOrEqual(100);
  expect((await readDisk("/no/such/folder")).freePercent).toBeNull();
});

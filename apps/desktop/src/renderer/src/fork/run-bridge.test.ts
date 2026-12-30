import { afterEach, expect, it, vi } from "vitest";
import { pathInside, runHost } from "./run-bridge";

afterEach(() => vi.unstubAllGlobals());

it("reads only from inside the folder of the run", () => {
  expect(pathInside("/runs/a/", "/runs/a/shots/one.png")).toBe("shots/one.png");
  expect(pathInside("/runs/a", "shots/one.png")).toBe("shots/one.png");
  for (const outside of ["/runs/ab/one.png", "/etc/one.png", "../one.png", "shots/../../one.png", "~/one.png"]) {
    expect(pathInside("/runs/a", outside)).toBeNull();
  }
});

it("gives nothing for an image that is outside, gone or not an image", async () => {
  const readFile = vi.fn(async (_folder: string, path: string) =>
    path === "one.png" ? { ok: true, imageDataUrl: "data:image/png;base64,AA==" } : { ok: path === "notes.png" });
  vi.stubGlobal("desktopAPI", { forkWorkbench: { readFile } });
  expect(await runHost.readImage!("/runs/a", "/runs/a/one.png")).toBe("data:image/png;base64,AA==");
  expect(await runHost.readImage!("/runs/a", "/runs/a/gone.png")).toBeNull();
  expect(await runHost.readImage!("/runs/a", "/runs/a/notes.png")).toBeNull();
  readFile.mockClear();
  expect(await runHost.readImage!("/runs/a", "/etc/one.png")).toBeNull();
  expect(readFile).not.toHaveBeenCalled();
});

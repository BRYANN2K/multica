// @vitest-environment node
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { BrowserNotes } from "./browser-notes";

const note = (id: string) => ({ id, note: "Too small", tag: "a", selector: "a", text: "", url: "http://localhost", createdAt: 1 });
let folder: string;
beforeEach(async () => void (folder = await mkdtemp(join(tmpdir(), "notes-"))));
afterEach(() => rm(folder, { recursive: true }));

it("gives the notes back to the tab they were taken in", async () => {
  await new BrowserNotes(folder).save("b-1", [note("one")]);
  const later = new BrowserNotes(folder);
  expect(await later.read("b-1")).toEqual([note("one")]);
  expect(await later.read("b-2")).toEqual([]);
});

it("keeps the last list when several are saved at once", async () => {
  const notes = new BrowserNotes(folder);
  void notes.save("b-1", [note("one")]);
  void notes.save("b-1", [note("one"), note("two")]);
  expect((await notes.read("b-1")).map(({ id }) => id)).toEqual(["one", "two"]);
  await notes.save("b-1", []);
  expect(await readdir(folder)).toEqual([]);
});

it("stays in its folder, and survives a damaged file", async () => {
  const notes = new BrowserNotes(folder);
  await notes.save("../out", [note("one")]);
  expect(await readdir(folder)).toEqual([]);
  await writeFile(join(folder, "b-1.json"), "{half");
  expect(await notes.read("b-1")).toEqual([]);
});

it("forgets what no tab can lead to any more", async () => {
  const notes = new BrowserNotes(folder);
  await notes.save("b-1", [note("one")]);
  await notes.forgetOld();
  expect(await readdir(folder)).toEqual(["b-1.json"]);
  await notes.forgetOld(Date.now() + 91 * 24 * 60 * 60_000);
  expect(await readdir(folder)).toEqual([]);
});

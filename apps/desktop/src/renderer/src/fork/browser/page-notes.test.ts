import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ForkBrowserTabAnnotation } from "@shared/fork-workbench";
import { usePageNotes } from "./page-notes";

const note = (id: string) => ({ id }) as ForkBrowserTabAnnotation;
const disk = new Map<string, ForkBrowserTabAnnotation[]>();
const api = {
  readBrowserAnnotations: vi.fn(async (tabId: string) => disk.get(tabId) ?? []),
  syncBrowserAnnotations: vi.fn(async (tabId: string, notes: ForkBrowserTabAnnotation[]) => void disk.set(tabId, notes)),
};
const idsOf = (notes: ForkBrowserTabAnnotation[] | undefined) => notes?.map(({ id }) => id);

beforeEach(() => {
  vi.clearAllMocks();
  disk.clear();
  window.desktopAPI = { forkWorkbench: api } as never;
});

it("finds the notes again when the tab comes back, without saving anything", async () => {
  disk.set("b-1", [note("kept")]);
  const { result, unmount } = renderHook(() => usePageNotes("b-1"));
  await waitFor(() => expect(idsOf(result.current[0])).toEqual(["kept"]));
  expect(api.syncBrowserAnnotations).not.toHaveBeenCalled();
  act(() => result.current[1]((notes) => [...notes, note("new")]));
  expect(idsOf(disk.get("b-1"))).toEqual(["kept", "new"]);
  unmount();
  const again = renderHook(() => usePageNotes("b-1"));
  await waitFor(() => expect(idsOf(again.result.current[0])).toEqual(["kept", "new"]));
});

it("does not erase what was kept when a note comes first", async () => {
  disk.set("b-1", [note("kept")]);
  const { result } = renderHook(() => usePageNotes("b-1"));
  act(() => result.current[1]((notes) => [...notes, note("early")]));
  expect(api.syncBrowserAnnotations).not.toHaveBeenCalled();
  await waitFor(() => expect(idsOf(result.current[0])).toEqual(["kept", "early"]));
  expect(idsOf(disk.get("b-1"))).toEqual(["kept", "early"]);
});

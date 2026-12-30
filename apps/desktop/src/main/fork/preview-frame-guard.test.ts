import { describe, expect, it, vi } from "vitest";
import { installPreviewFrameGuard, leavesPreview, type FrameNavigation } from "./preview-frame-guard";

const APP = { url: "file:///app/index.html" };
const PREVIEW = { url: "about:srcdoc" };
const nav = (over: Partial<FrameNavigation>): FrameNavigation => ({
  url: "https://example.com/?data=1", isMainFrame: false, frame: PREVIEW, initiator: PREVIEW, preventDefault: vi.fn(), ...over,
});

describe("preview frame guard", () => {
  it("AC-C5-4: stops a preview from leaving for another address", () => {
    expect(leavesPreview(nav({}))).toBe(true);
    expect(leavesPreview(nav({ initiator: null }))).toBe(true);
  });

  it("lets a preview load, reload and move inside itself", () => {
    expect(leavesPreview(nav({ url: "about:srcdoc#part", initiator: APP }))).toBe(false);
    expect(leavesPreview(nav({ url: "about:srcdoc" }))).toBe(false);
  });

  it("leaves the window and the frames the app points elsewhere alone", () => {
    expect(leavesPreview(nav({ isMainFrame: true, frame: APP }))).toBe(false);
    expect(leavesPreview(nav({ initiator: APP }))).toBe(false);
    expect(leavesPreview(nav({ frame: { url: "https://plugin.example.com" } }))).toBe(false);
  });

  it("cancels only what leaves", () => {
    let listener = (_: FrameNavigation) => {};
    vi.spyOn(console, "warn").mockImplementation(() => {});
    installPreviewFrameGuard({ webContents: { on: (_event, next) => (listener = next) } });
    const out = nav({});
    const inside = nav({ url: "about:srcdoc" });
    listener(out);
    listener(inside);
    expect(out.preventDefault).toHaveBeenCalledOnce();
    expect(inside.preventDefault).not.toHaveBeenCalled();
  });
});

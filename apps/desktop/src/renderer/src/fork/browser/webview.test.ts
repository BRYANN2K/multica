import { afterEach, describe, expect, it, vi } from "vitest";
import { keepKeyboard, type Webview } from "./webview";

describe("keepKeyboard", () => {
  let point = (_: { tabId: string }) => {};
  const setup = () => {
    // The page an agent clicks in takes the focus of the whole window.
    document.body.innerHTML = `<input id="mine" /><div id="page" tabindex="0"></div>`;
    window.desktopAPI = {
      forkWorkbench: { onBrowserPointer: vi.fn((listener) => ((point = listener), () => (point = () => {}))) },
    } as never;
    const mine = document.querySelector<HTMLElement>("#mine")!;
    const page = document.querySelector<HTMLElement>("#page")!;
    mine.focus();
    return { mine, page, stop: keepKeyboard(page as Webview, "a") };
  };
  afterEach(() => void (document.body.innerHTML = ""));

  it("returns the keyboard to the field the person was typing in", () => {
    const { mine, page } = setup();
    page.focus();
    point({ tabId: "a" });
    expect(document.activeElement).toBe(mine);
  });

  it("lets go of the page when the person was typing nowhere", () => {
    const { mine, page } = setup();
    mine.remove();
    page.focus();
    point({ tabId: "a" });
    expect(document.activeElement).toBe(document.body);
  });

  it("minds its own page, and stops when the agent does", () => {
    const { page, stop } = setup();
    page.focus();
    point({ tabId: "b" });
    expect(document.activeElement).toBe(page);
    stop();
    point({ tabId: "a" });
    expect(document.activeElement).toBe(page);
  });
});

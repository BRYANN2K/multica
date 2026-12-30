import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FreePage, PAGE_CSP, pageDocument } from "./free-page";

const THEME = { tokens: { "--background": "white", "--font-sans": "Secret Sans" }, colorScheme: "light" } as never;
const HOSTILE = [
  '<meta http-equiv="Content-Security-Policy" content="default-src *">',
  '</head><head><base href="https://example.com/">',
  '<form action="https://example.com"><input></form>',
  '<iframe sandbox="allow-scripts allow-same-origin" src="https://example.com"></iframe>',
].join("");

describe("free page", () => {
  it("allows only inline script and style and data pictures and fonts", () => {
    expect(PAGE_CSP).toBe("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:");
  });

  it("puts its policy before anything the page wrote, so the page cannot widen it", () => {
    const doc = new DOMParser().parseFromString(pageDocument(HOSTILE, THEME), "text/html");
    const first = doc.head.firstElementChild!;
    expect(first.getAttribute("http-equiv")).toBe("Content-Security-Policy");
    expect(first.getAttribute("content")).toBe(PAGE_CSP);
    // A second policy can only narrow the first; what the page wrote stays after it.
    expect(pageDocument(HOSTILE, THEME).indexOf(PAGE_CSP)).toBeLessThan(pageDocument(HOSTILE, THEME).indexOf(HOSTILE));
  });

  it("receives the theme's colors and nothing else", () => {
    const doc = pageDocument("", THEME);
    expect(doc).toContain("--background:white");
    expect(doc).not.toContain("Secret Sans");
  });

  it("runs in a frame with scripts and nothing else, whatever the page says", () => {
    const { container } = render(<FreePage html={HOSTILE} title="Page" />);
    const frames = container.querySelectorAll("iframe");
    expect(frames).toHaveLength(1);
    expect(frames[0]!.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frames[0]!.getAttribute("src")).toBeNull();
    expect(frames[0]!.getAttribute("referrerpolicy")).toBe("no-referrer");
  });
});

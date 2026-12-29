import { describe, expect, it, vi } from "vitest";
import type { Attachment } from "@multica/core/types";
import { matchAttachmentByURL } from "@multica/core/attachments/image-sequence";
import { buildHtmlBlockDocument, NO_HTML_BLOCK_THEME } from "./html-block-document";
import {
  HTML_BLOCK_IMAGE_LIMITS,
  embedHtmlBlockImages,
  findHtmlBlockImages,
  loadHtmlBlockImages,
  placeholderImage,
} from "./html-block-images";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const file = (n: number, over: Partial<Attachment> = {}) =>
  ({ id: id(n), filename: `${n}.png`, content_type: "image/png", size_bytes: 3, url: `https://files.example.com/${id(n)}.png`, download_url: "", markdown_url: "", ...over }) as Attachment;
const address = (n: number) => `/api/attachments/${id(n)}/download`;
const from = (...files: Attachment[]) => (url: string) => matchAttachmentByURL(url, files);
const png = (size = 3) => Promise.resolve(new Blob([new Uint8Array(size)]));

describe("images in a preview", () => {
  it("AC-C5-1: writes the message's images in, wherever the page names them", async () => {
    const html =
      `<img src="${address(1)}"><img srcset="https://app.example.com${address(2)} 1x, ${address(1)}, 2x">` +
      `<div style="background:url(${address(2)})"></div><script>new Image().src='https://files.example.com/${id(1)}.png?exp=1'</script>`;
    const resolve = from(file(1), file(2));
    const images = findHtmlBlockImages(html, resolve);
    expect(images.map(({ attachment, uses }) => [attachment.id, uses])).toEqual([[id(1), 3], [id(2), 2]]);

    const loaded = await loadHtmlBlockImages(images, () => png());
    const sources = new Map([...loaded].map(([key, image]) => [key, "src" in image ? image.src : ""]));
    const out = embedHtmlBlockImages(html, resolve, sources);
    expect(out.match(/data:image\/png;base64,/g)).toHaveLength(5);
    expect(out).not.toContain("/api/attachments/");
    expect(out).toContain(", 2x");
  });

  it("AC-C5-2: leaves every other address to the frame, which refuses it", () => {
    const html = `<img src="${address(9)}"><img src="/etc/hosts"><img src="https://example.com/a.png">`;
    expect(findHtmlBlockImages(html, from(file(1)))).toEqual([]);
    expect(findHtmlBlockImages(`<a href="${address(1)}">`, from(file(1, { filename: "a.pdf", content_type: "application/pdf" })))).toEqual([]);
  });

  it("AC-C5-3: refuses what passes a limit, says which, and keeps the others", async () => {
    const { bytesPerImage, images: max } = HTML_BLOCK_IMAGE_LIMITS;
    const all = Array.from({ length: max + 1 }, (_, i) => ({ attachment: file(i), uses: 1 }));
    all[1]!.attachment.size_bytes = bytesPerImage + 1;
    const fetchBytes = vi.fn((a: Attachment) => (a.id === id(2) ? Promise.reject(new Error("gone")) : png()));
    const loaded = await loadHtmlBlockImages(all, fetchBytes);
    expect(loaded.get(id(1))).toEqual({ refused: "tooLarge" });
    expect(loaded.get(id(2))).toEqual({ refused: "unavailable" });
    expect(loaded.get(id(max))).toEqual({ refused: "tooMany" });
    expect(loaded.get(id(3))).toHaveProperty("src");
    // What is refused on its record is never fetched.
    expect(fetchBytes).toHaveBeenCalledTimes(max - 1);
  });

  it("AC-C5-3: counts the bytes of a page, with every repeat, and trusts the bytes over the record", async () => {
    const { bytesPerImage } = HTML_BLOCK_IMAGE_LIMITS;
    const big = file(1, { size_bytes: bytesPerImage });
    const loaded = await loadHtmlBlockImages(
      [{ attachment: big, uses: 2 }, { attachment: file(2), uses: 1 }, { attachment: file(3, { size_bytes: 0 }), uses: 1 }],
      (a) => png(a.id === id(3) ? bytesPerImage + 1 : 3),
    );
    expect(loaded.get(id(1))).toHaveProperty("src");
    expect(loaded.get(id(2))).toEqual({ refused: "pageFull" });
    expect(loaded.get(id(3))).toEqual({ refused: "tooLarge" });
  });

  it("draws a reason in any script, safe in any quoting", () => {
    const src = placeholderImage("Image < 8 МБ のみ");
    expect(src).toMatch(/^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/);
    const svg = new TextDecoder().decode(Uint8Array.from(atob(src.split(",")[1]!), (c) => c.charCodeAt(0)));
    expect(svg).toContain("Image &lt; 8 МБ のみ");
  });

  it("AC-C5-4: the document refuses the network before the author's markup", () => {
    const doc = buildHtmlBlockDocument("<!doctype html><p>hi</p>", NO_HTML_BLOCK_THEME, "data:x");
    const policy = /Content-Security-Policy" content="([^"]+)"/.exec(doc)![1]!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toMatch(/https?:|\*/);
    expect(doc.indexOf("Content-Security-Policy")).toBeLessThan(doc.indexOf("<p>hi</p>"));
  });
});

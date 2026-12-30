import type { Attachment } from "@multica/core/types";
import { isImageAttachment } from "@multica/core/attachments/image-sequence";

/**
 * Images inside a ```html block.
 *
 * The page is written by an agent, so its frame has no network and cannot sign
 * in. An image it names loads only when it is an attachment of the same
 * message: the app fetches the bytes and writes them into the document before
 * the frame sees it. Everything else is refused by the frame's own policy and
 * drawn as a placeholder that says why.
 */

/** Technical limits: the bytes travel inside the document string. */
export const HTML_BLOCK_IMAGE_LIMITS = {
  bytesPerImage: 8 * 1024 * 1024,
  images: 32,
  bytesPerPage: 16 * 1024 * 1024,
} as const;

export type HtmlBlockImageRefusal = "tooLarge" | "tooMany" | "pageFull" | "unavailable";

const URL_TOKEN_RE = /(?:https?:\/\/|\/)[^\s"'`()<>\\]+/g;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

type Resolve = (url: string) => Attachment | undefined;

function replaceImageUrls(
  html: string,
  resolve: Resolve,
  replace: (attachment: Attachment) => string | undefined,
): string {
  if (!UUID_RE.test(html)) return html;
  return html.replace(URL_TOKEN_RE, (token) => {
    if (!UUID_RE.test(token)) return token;
    // A `srcset` separates its candidates with a comma after the address.
    const url = token.replace(/[,;]+$/, "");
    const attachment = resolve(url);
    if (!attachment || !isImageAttachment(attachment.content_type, attachment.filename)) return token;
    return (replace(attachment) ?? url) + token.slice(url.length);
  });
}

export interface HtmlBlockImage {
  attachment: Attachment;
  /** How many times the page writes its address; each one costs its bytes. */
  uses: number;
}

/** The message's images this page names, in the order it names them. */
export function findHtmlBlockImages(html: string, resolve: Resolve): HtmlBlockImage[] {
  const found = new Map<string, HtmlBlockImage>();
  replaceImageUrls(html, resolve, (attachment) => {
    const known = found.get(attachment.id);
    if (known) known.uses += 1;
    else found.set(attachment.id, { attachment, uses: 1 });
    return undefined;
  });
  return [...found.values()];
}

export function embedHtmlBlockImages(
  html: string,
  resolve: Resolve,
  sources: ReadonlyMap<string, string>,
): string {
  if (sources.size === 0) return html;
  return replaceImageUrls(html, resolve, (attachment) => sources.get(attachment.id));
}

export type LoadedHtmlBlockImage = { src: string } | { refused: HtmlBlockImageRefusal };

/**
 * Loads the images a page may show. Sizes are checked on the record before
 * fetching, and on the bytes after, since a record can be missing its size.
 */
export async function loadHtmlBlockImages(
  images: readonly HtmlBlockImage[],
  fetchBytes: (attachment: Attachment) => Promise<Blob>,
): Promise<Map<string, LoadedHtmlBlockImage>> {
  const { bytesPerImage, bytesPerPage, images: maxImages } = HTML_BLOCK_IMAGE_LIMITS;
  const loaded = new Map<string, LoadedHtmlBlockImage>();
  const wanted: HtmlBlockImage[] = [];
  let planned = 0;
  images.forEach((image, index) => {
    const { id, size_bytes: size } = image.attachment;
    if (index >= maxImages) loaded.set(id, { refused: "tooMany" });
    else if (size > bytesPerImage) loaded.set(id, { refused: "tooLarge" });
    else if (planned + size * image.uses > bytesPerPage) loaded.set(id, { refused: "pageFull" });
    else {
      planned += size * image.uses;
      wanted.push(image);
    }
  });

  const blobs = await Promise.all(
    wanted.map(({ attachment }) => fetchBytes(attachment).catch(() => null)),
  );
  let used = 0;
  for (const [index, { attachment, uses }] of wanted.entries()) {
    const blob = blobs[index];
    if (!blob) loaded.set(attachment.id, { refused: "unavailable" });
    else if (blob.size > bytesPerImage) loaded.set(attachment.id, { refused: "tooLarge" });
    else if (used + blob.size * uses > bytesPerPage) loaded.set(attachment.id, { refused: "pageFull" });
    else {
      used += blob.size * uses;
      const type = attachment.content_type.startsWith("image/") ? attachment.content_type : blob.type;
      loaded.set(attachment.id, { src: await dataUrl(new Blob([blob], { type })) });
    }
  }
  return loaded;
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("unreadable image"));
    reader.readAsDataURL(blob);
  });
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/**
 * A picture that says why an image is not there. It is drawn inside the page,
 * on whatever background its author chose, so it uses one mid grey that reads
 * on light and on dark. Base64, so it fits in any quoting.
 */
export function placeholderImage(reason: string): string {
  const width = Math.max(240, Math.round([...reason].length * 8.5) + 48);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="72" viewBox="0 0 ${width} 72">` +
    `<rect x="1" y="1" width="${width - 2}" height="70" rx="8" fill="#808080" fill-opacity=".1" stroke="#808080" stroke-opacity=".5" stroke-dasharray="4 4"/>` +
    `<text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" font-family="system-ui,sans-serif" font-size="13" fill="#808080">${escapeXml(reason)}</text></svg>`;
  const bytes = new TextEncoder().encode(svg);
  return `data:image/svg+xml;base64,${btoa(String.fromCharCode(...bytes))}`;
}

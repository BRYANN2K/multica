/**
 * Sanitization helpers for untrusted foreign text read from a design canvas.
 *
 * Every frame name, canvas name, element label, status name, and error message
 * returned by the canvas server is treated as foreign text: control characters
 * and Unicode bidi overrides are stripped, whitespace is collapsed, and length
 * is bounded.
 */

// Control characters (C0/C1) and Unicode bidi control characters that could
// spoof directionality or inject invisible formatting into UI labels or chat.
// eslint-disable-next-line no-control-regex -- removing control characters is the point
const UNSAFE_CHARS = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// Every other character that shows nothing, which could hide an instruction in
// a name handed to an agent. Joiners and emoji selectors stay: some scripts and
// emoji need them, though never several in a row.
const INVISIBLE_CHARS = /(?!\u200C|\u200D|\uFE0E|\uFE0F)[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const JOINER_RUNS = /(?:\u200C|\u200D){2,}/g;

/** Clean a foreign string from the canvas into one safe single-line label. */
export function sanitizeCanvasText(value: unknown, maxLength = 160): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(UNSAFE_CHARS, " ")
    .replace(INVISIBLE_CHARS, "")
    .replace(JOINER_RUNS, "")
    .replace(/\s+/g, " ")
    .trim()
    .toWellFormed();
  if (cleaned.length <= maxLength) return cleaned;
  const cut = cleaned.slice(0, Math.max(1, maxLength - 1)).replace(/[\uD800-\uDBFF]$/, "");
  return `${cut.trimEnd()}…`;
}

function decodeBasicEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readAttr(tagAttrs: string, attrName: string): string | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = re.exec(tagAttrs);
  const raw = match?.[1] ?? match?.[2];
  if (!raw) return null;
  const clean = sanitizeCanvasText(decodeBasicEntities(raw), 100);
  return clean || null;
}

const VALID_ELEMENT_ID = /^[A-Za-z0-9_-]{1,120}$/;

/**
 * Extracts a short, safe display label for `elementId` from raw frame HTML
 * without parsing or executing scripts. Looks for the element carrying
 * `data-doop-id="<elementId>"` and prefers its explicit layer name, ARIA label,
 * title, or short visible text.
 */
export function extractElementLabelFromHtml(html: string, elementId: string): string | null {
  if (!html || !VALID_ELEMENT_ID.test(elementId)) return null;
  const escaped = escapeRegExp(elementId);
  const tagPattern = new RegExp(
    `<([a-zA-Z][a-zA-Z0-9:-]*)\\b([^>]*\\bdata-doop-id\\s*=\\s*(?:"${escaped}"|'${escaped}')[^>]*)>`,
    "i",
  );
  const match = tagPattern.exec(html);
  if (!match) return null;
  const attrs = match[2] ?? "";

  const explicit =
    readAttr(attrs, "data-doop-name") ??
    readAttr(attrs, "aria-label") ??
    readAttr(attrs, "title");
  if (explicit) return explicit;

  const tagName = match[1]!;
  // Read a bounded slice right after the opening tag for short text content.
  const afterStart = match.index + match[0].length;
  const rawSnippet = html.slice(afterStart, afterStart + 800);
  const withoutHidden = rawSnippet
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ");
  const closePattern = new RegExp(`</${escapeRegExp(tagName)}\\b`, "i");
  const closeIdx = withoutHidden.search(closePattern);
  const bounded = closeIdx >= 0 ? withoutHidden.slice(0, closeIdx) : withoutHidden;
  const firstText = bounded.replace(/<[^>]+>/g, " ");
  const cleanText = sanitizeCanvasText(decodeBasicEntities(firstText), 64);
  return cleanText || null;
}

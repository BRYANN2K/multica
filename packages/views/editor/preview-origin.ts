import { createContext, use, useCallback } from "react";
import { hashSource } from "./utils/source-hash";

/** Where the previews of one message can be opened again, on their own. */
export interface PreviewOrigin {
  /** The message as stored: a preview it does not hold cannot be found again. */
  content: string;
  open: (key: string, title: string | undefined) => void;
}

export const PreviewOriginContext = createContext<PreviewOrigin | null>(null);

/** Names one preview of a message by its source. */
export function previewKey(html: string): string {
  return hashSource(html.trim());
}

/** Opens this preview in a tab, or undefined where it has none to open in. */
export function useOpenPreview(html: string, title: string | null | undefined): (() => void) | undefined {
  const origin = use(PreviewOriginContext);
  const open = useCallback(
    () => origin?.open(previewKey(html), title?.trim() || undefined),
    [origin, html, title],
  );
  return origin && holds(origin.content, html) ? open : undefined;
}

// A fence inside a list or a quote is indented there, so compare its lines.
function holds(content: string, html: string): boolean {
  return html.trim().split("\n").every((line) => content.includes(line.trim()));
}

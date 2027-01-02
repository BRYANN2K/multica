// The running apps shown by the preview view. They live beside the panes, not
// in the view, so that changing task, step or studio reloads none of them.

import { useImperativeHandle, useLayoutEffect, useRef, type Ref } from "react";
import { create } from "zustand";
import type { HostPageHandle } from "@multica/views/platform";
import { cn } from "@multica/ui/lib/utils";
import type { Webview } from "../browser/webview";
import { useSlotStyle } from "./slot-rect";

const PARTITION = "persist:multica-preview";
/** How many are kept: each is a browser page with its own memory. */
const KEPT = 4;

interface KeptPagesState {
  /** Addresses, the last one shown at the end. */
  urls: string[];
  slot: { url: string; element: HTMLElement } | null;
}

export const useKeptPages = create<KeptPagesState>()(() => ({ urls: [], slot: null }));
const views = new Map<string, Webview>();

function show(url: string, element: HTMLElement): () => void {
  useKeptPages.setState(({ urls }) => ({
    urls: [...urls.filter((kept) => kept !== url), url].slice(-KEPT),
    slot: { url, element },
  }));
  return () => useKeptPages.setState(({ slot }) => (slot?.element === element ? { slot: null } : {}));
}

/** The place of a page in the preview view. */
export function PreviewPage({ url, ref }: { url: string; ref?: Ref<HostPageHandle> }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => show(url, place.current!), [url]);
  useImperativeHandle(
    ref,
    () => ({
      back: () => {
        const view = views.get(url);
        if (view?.canGoBack()) view.goBack();
      },
      reload: () => views.get(url)?.reload(),
    }),
    [url],
  );
  return <div ref={place} data-kept-page-slot className="size-full" />;
}

/** Mounted once, in the panes' stage. */
export function KeptPages() {
  const urls = useKeptPages((state) => state.urls);
  const slot = useKeptPages((state) => state.slot);
  const style = useSlotStyle(slot?.element ?? null);
  // In a stable order: moving a page in the document would reload it.
  return [...urls].sort().map((url) => {
    const shown = style !== null && slot?.url === url;
    return (
      <div
        key={url}
        data-kept-page={url}
        inert={!shown}
        aria-hidden={!shown}
        style={shown ? style : undefined}
        className={cn("absolute inset-0 overflow-hidden", !shown && "pointer-events-none opacity-0")}
      >
        <webview
          ref={
            ((view: Webview | null) => {
              if (view) views.set(url, view);
              else views.delete(url);
            }) as never
          }
          src={url}
          partition={PARTITION}
          {...({ allowpopups: "true" } as object)}
          style={{ display: "flex", width: "100%", height: "100%" }}
        />
      </div>
    );
  });
}

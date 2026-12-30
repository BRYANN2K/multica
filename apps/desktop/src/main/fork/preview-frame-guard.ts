import type { WebFrameMain } from "electron";
import { describeBlockedNavigation } from "../navigation-guard";

/** The subset of the event this module reads — keeps it unit-testable. */
export interface FrameNavigation {
  url: string;
  isMainFrame: boolean;
  frame?: Pick<WebFrameMain, "url"> | null;
  initiator?: Pick<WebFrameMain, "url"> | null;
  preventDefault(): void;
}

export type PreviewFrameGuardWindow = {
  webContents: {
    on(event: "will-frame-navigate", listener: (details: FrameNavigation) => void): unknown;
  };
};

const PREVIEW_DOCUMENT = "about:srcdoc";

/**
 * An HTML preview is a document an agent wrote, shown in a frame without
 * network. Its policy cannot stop the frame from navigating itself, and an
 * address can carry data out, so that is refused here. A frame the app or a
 * plugin host points somewhere is not the preview's doing and goes through.
 */
export function leavesPreview({ url, isMainFrame, frame, initiator }: FrameNavigation): boolean {
  if (isMainFrame || !frame?.url.startsWith(PREVIEW_DOCUMENT)) return false;
  if (url.startsWith(PREVIEW_DOCUMENT)) return false;
  return !initiator || initiator.url.startsWith(PREVIEW_DOCUMENT);
}

export function installPreviewFrameGuard(window: PreviewFrameGuardWindow): void {
  window.webContents.on("will-frame-navigate", (details) => {
    if (!leavesPreview(details)) return;
    details.preventDefault();
    console.warn(`[security] blocked a preview from navigating to ${describeBlockedNavigation(details.url)}`);
  });
}

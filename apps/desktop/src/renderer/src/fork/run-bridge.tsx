// What the desktop app adds to a run read as a conversation: the images the
// agent opened, read from the folder the run works in on this Mac.

import type { ReactNode } from "react";
import { RunHostProvider, type RunHost } from "@multica/views/chat/run";

/** A path inside the folder, or null. The main process checks it again, links included. */
export function pathInside(folder: string, path: string): string | null {
  const root = folder.replace(/\/+$/, "");
  if (path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  return path.startsWith("/") || path.startsWith("~") || path.split("/").includes("..") ? null : path;
}

export const runHost: RunHost = {
  readImage: async (folder, path) => {
    const inside = pathInside(folder, path);
    if (!inside) return null;
    const file = await window.desktopAPI.forkWorkbench.readFile(folder, inside);
    return (file.ok && file.imageDataUrl) || null;
  },
};

export function RunBridge({ children }: { children: ReactNode }) {
  return <RunHostProvider value={runHost}>{children}</RunHostProvider>;
}

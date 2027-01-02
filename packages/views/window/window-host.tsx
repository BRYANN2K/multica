"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { PanelPlace } from "@multica/core/panel";
import { useWindowStore } from "@multica/core/window";

/** Something the window can put in the center, or beside it. */
export type WindowTarget =
  | { kind: "issue"; id: string }
  | { kind: "chat"; id: string }
  | { kind: "link"; url: string }
  | { kind: "review"; issueId: string; pull?: string }
  | { kind: "changes" }
  /** The tools that belong to no project. */
  | { kind: "this-mac" }
  | { kind: "file"; root: string; path: string }
  | { kind: "terminal"; id: string }
  | { kind: "new-terminal"; targetId: string; title?: string; cwd?: string };

export interface OpenTerminal {
  id: string;
  title: string;
  /** An agent holds it. */
  agentName: string | null;
  /** The project it was opened in; null for none, absent when not known. */
  projectId?: string | null;
  startedAt: number | null;
}

/** One of the window's tools, as the search offers it by name. */
export interface WindowTool {
  id: "terminal" | "browser" | "changes" | "files";
  label: string;
  run: () => void;
}

/** What the desktop window lends to the pages. Absent in a web browser. */
export interface WindowHost {
  place: PanelPlace;
  /** The project whose studios the window shows, whatever the page; null for none. */
  projectId?: string | null;
  open: (target: WindowTarget, how?: { beside?: boolean }) => void;
  terminals: OpenTerminal[];
  /** How many tools open belong to no project. */
  looseTools?: number;
  stopTerminal: (id: string) => void;
  tools?: readonly WindowTool[];
}

const Context = createContext<WindowHost | null>(null);

export function WindowHostProvider({ host, children }: { host: WindowHost | null; children: ReactNode }) {
  return <Context.Provider value={host}>{children}</Context.Provider>;
}

/** Null outside the full window: hide what needs it. */
export const useWindowHost = (): WindowHost | null => useContext(Context);

/** The page is drawn in the full window. The setting alone is on everywhere,
 *  the web included: the window also has to be there. */
export function useInWindow(): boolean {
  const enabled = useWindowStore((s) => s.enabled);
  return useWindowHost() !== null && enabled;
}

/** The page is drawn in the full window's Studio frame. */
export function useInStudio(): boolean {
  const studio = useWindowStore((s) => s.frame === "studio");
  return useInWindow() && studio;
}

"use client";

import { createContext, use, type ReactNode } from "react";

/** What the desktop app adds to a run read as a conversation. The web app has none of it. */
export interface RunHost {
  /** An image of a run's folder as a data URL. Null when it is not there, or outside the folder. */
  readImage?: (folder: string, path: string) => Promise<string | null>;
}

const NO_HOST: RunHost = {};
const RunHostContext = createContext<RunHost>(NO_HOST);

export function RunHostProvider({ value, children }: { value: RunHost; children: ReactNode }) {
  return <RunHostContext.Provider value={value}>{children}</RunHostContext.Provider>;
}

export function useRunHost(): RunHost {
  return use(RunHostContext);
}

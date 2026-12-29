"use client";

import { createContext, useContext, type ReactNode } from "react";

/** Free space on a machine's disk, for the machines the app can look at. */
export interface PlanDisk {
  daemonId: string | null;
  name: string;
  freePercent: number;
}

/** What the desktop app adds to the Plan page. The web app has none of it. */
export interface PlanHost {
  /** Opens the review of a card's code. Without it, the card itself opens. */
  openReview?: (issueId: string) => void;
  disks?: readonly PlanDisk[];
}

const NO_HOST: PlanHost = {};
const PlanHostContext = createContext<PlanHost>(NO_HOST);

export function PlanHostProvider({ value, children }: { value: PlanHost; children: ReactNode }) {
  return <PlanHostContext.Provider value={value}>{children}</PlanHostContext.Provider>;
}

export function usePlanHost(): PlanHost {
  return useContext(PlanHostContext);
}

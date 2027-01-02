"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ReadBranches } from "@multica/core/projects/branches";
import type { OpenPullFiles } from "@multica/core/projects/open-pulls";
import type { PromisesApi } from "@multica/core/projects/promises";
import type { TrainApi } from "@multica/core/projects/train";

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
  /** Where the code of a repository is, branch by branch. */
  readBranches?: ReadBranches;
  /** Every branch name of a repository, for choosing one in its settings. */
  listBranches?: (repo: string) => Promise<string[]>;
  /** The files of open pull requests of a repository. Those it cannot read are left out. */
  readOpenPulls?: (repo: string, numbers: number[]) => Promise<OpenPullFiles[]>;
  /** Merges several approved pull requests in order. */
  train?: TrainApi;
  /** Tries the commands of the promises, and knows where they were merged. */
  promises?: PromisesApi;
}

const NO_HOST: PlanHost = {};
const PlanHostContext = createContext<PlanHost>(NO_HOST);

export function PlanHostProvider({ value, children }: { value: PlanHost; children: ReactNode }) {
  return <PlanHostContext.Provider value={value}>{children}</PlanHostContext.Provider>;
}

export function usePlanHost(): PlanHost {
  return useContext(PlanHostContext);
}

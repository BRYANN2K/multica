import { create } from "zustand";
import type { IssueStatus } from "../types";

interface SendBackState {
  /** The task and the earlier step it is about to go back to. */
  target: { issueId: string; status: IssueStatus } | null;
  ask: (issueId: string, status: IssueStatus) => void;
  close: () => void;
}

export const useSendBackStore = create<SendBackState>()((set) => ({
  target: null,
  ask: (issueId, status) => set({ target: { issueId, status } }),
  close: () => set({ target: null }),
}));

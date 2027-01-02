/** The part of a dossier being talked about. In memory only: it belongs to the conversation of the moment. */

import { create } from "zustand";

interface DossierFocusState {
  /** By task: the section picked. */
  picked: Record<string, string | null>;
  pick: (issueId: string, key: string | null) => void;
}

export const useDossierFocus = create<DossierFocusState>()((set) => ({
  picked: {},
  pick: (issueId, key) => set((s) => ({ picked: { ...s.picked, [issueId]: key } })),
}));

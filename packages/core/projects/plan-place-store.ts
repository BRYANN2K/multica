"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

/** Where a person was in Pilot, in one workspace. */
export interface PilotPlace {
  /** The row being read, and how far the list was scrolled. Kept while the app is open. */
  selected?: string;
  scroll?: number;
  /** The groups the person opened or folded. Kept on this computer, like the filters. */
  open?: Readonly<Record<string, boolean>>;
  /** The project the list is narrowed to. */
  project?: string | null;
  /** The project whose history is read. */
  doneProject?: string | null;
}

interface PilotPlaceState {
  places: Readonly<Record<string, PilotPlace>>;
  keep: (wsId: string, patch: Partial<PilotPlace>) => void;
}

export const usePilotPlaceStore = create<PilotPlaceState>()(
  persist(
    (set) => ({
      places: {},
      keep: (wsId, patch) => set((s) => ({ places: { ...s.places, [wsId]: { ...s.places[wsId], ...patch } } })),
    }),
    {
      name: "multica_pilot_place",
      storage: createJSONStorage(() => defaultStorage),
      partialize: (s) => ({
        places: Object.fromEntries(
          Object.entries(s.places).map(([wsId, { open, project, doneProject }]) => [wsId, { open, project, doneProject }]),
        ),
      }),
    },
  ),
);

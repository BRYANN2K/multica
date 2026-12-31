// What the window's frame remembers: where each mode was left, which sides are
// open, and the tab each project keeps beside the center.

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { WindowMode } from "@multica/core/window";
import type { SideKey } from "./model";

export const BESIDE_WIDTH = 640;

interface FrameState {
  /** Per scope (workspace and project), the last page of each mode. */
  places: Record<string, Partial<Record<WindowMode, string>>>;
  side: Partial<Record<SideKey, boolean>>;
  /** Per scope, the tab shown beside the center. */
  beside: Record<string, string>;
  besideWidth: Record<string, number>;
  /** The right panel on the home, which starts closed there whatever it is elsewhere. */
  homePanel: boolean;
  /** The files panel is one for the app: the mode it is showing for, and each mode's choice. */
  filesAt: string;
  files: Record<string, boolean>;
  /** The right panel as a sheet, in a narrow window. Not kept. */
  panelSheet: boolean;

  rememberPlace: (scope: string, mode: WindowMode, url: string) => void;
  setSide: (key: SideKey, open: boolean) => void;
  setBeside: (scope: string, tabId: string | null) => void;
  setBesideWidth: (scope: string, width: number) => void;
  setPanelSheet: (open: boolean) => void;
  setHomePanel: (open: boolean) => void;
  /** To another mode: the one left keeps whether the panel was open there. */
  moveFiles: (to: string, open: boolean) => void;
}

export const useFrameStore = create<FrameState>()(
  persist(
    (set) => ({
      places: {},
      side: {},
      beside: {},
      besideWidth: {},
      homePanel: false,
      filesAt: "",
      files: {},
      panelSheet: false,

      rememberPlace: (scope, mode, url) =>
        set((state) =>
          state.places[scope]?.[mode] === url
            ? state
            : { places: { ...state.places, [scope]: { ...state.places[scope], [mode]: url } } },
        ),
      setSide: (key, open) => set((state) => (state.side[key] === open ? state : { side: { ...state.side, [key]: open } })),
      setBeside: (scope, tabId) =>
        set((state) => {
          if ((state.beside[scope] ?? null) === tabId) return state;
          const { [scope]: _old, ...others } = state.beside;
          return { beside: tabId ? { ...others, [scope]: tabId } : others };
        }),
      setBesideWidth: (scope, width) => set((state) => ({ besideWidth: { ...state.besideWidth, [scope]: width } })),
      setPanelSheet: (panelSheet) => set({ panelSheet }),
      setHomePanel: (homePanel) => set({ homePanel }),
      moveFiles: (filesAt, open) => set((state) => ({ filesAt, files: { ...state.files, [state.filesAt]: open } })),
    }),
    {
      name: "multica_fork_frame",
      partialize: ({ places, side, beside, besideWidth, homePanel, filesAt, files }) => ({
        places,
        side,
        beside,
        besideWidth,
        homePanel,
        filesAt,
        files,
      }),
    },
  ),
);

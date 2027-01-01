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
  /** Per scope, the active tab shown in the right pane. */
  beside: Record<string, string>;
  /** Per scope, ordered tabs living in the right pane. */
  besideTabs: Record<string, string[]>;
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
  addBesideTab: (scope: string, tabId: string, beforeTabId?: string | null) => void;
  removeBesideTab: (scope: string, tabId: string) => void;
  mergeAllLeft: (scope: string) => string | null;
  swapBesideTab: (scope: string, leftTabId: string) => string | null;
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
      besideTabs: {},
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
          const prevTabs = state.besideTabs[scope] ?? (state.beside[scope] ? [state.beside[scope]!] : []);
          if (!tabId) {
            if (!(scope in state.beside) && !(scope in state.besideTabs)) return state;
            const { [scope]: _old, ...others } = state.beside;
            const { [scope]: _oldTabs, ...otherTabs } = state.besideTabs;
            return { beside: others, besideTabs: otherTabs };
          }
          const nextTabs = prevTabs.includes(tabId) ? prevTabs : [...prevTabs, tabId];
          if (state.beside[scope] === tabId && nextTabs === prevTabs) return state;
          return {
            beside: { ...state.beside, [scope]: tabId },
            besideTabs: { ...state.besideTabs, [scope]: nextTabs },
          };
        }),
      addBesideTab: (scope, tabId, beforeTabId = null) =>
        set((state) => {
          const existing = state.besideTabs[scope] ?? (state.beside[scope] ? [state.beside[scope]!] : []);
          const without = existing.filter((id) => id !== tabId);
          const at = beforeTabId ? without.indexOf(beforeTabId) : -1;
          const nextTabs = at >= 0 ? [...without.slice(0, at), tabId, ...without.slice(at)] : [...without, tabId];
          return {
            beside: { ...state.beside, [scope]: tabId },
            besideTabs: { ...state.besideTabs, [scope]: nextTabs },
          };
        }),
      removeBesideTab: (scope, tabId) =>
        set((state) => {
          const existing = state.besideTabs[scope] ?? (state.beside[scope] ? [state.beside[scope]!] : []);
          const index = existing.indexOf(tabId);
          if (index < 0 && state.beside[scope] !== tabId) return state;
          const nextTabs = existing.filter((id) => id !== tabId);
          if (nextTabs.length === 0) {
            const { [scope]: _old, ...others } = state.beside;
            const { [scope]: _oldTabs, ...otherTabs } = state.besideTabs;
            return { beside: others, besideTabs: otherTabs };
          }
          const nextActive = state.beside[scope] === tabId ? nextTabs[Math.max(0, index - 1)]! : state.beside[scope]!;
          return {
            beside: { ...state.beside, [scope]: nextActive },
            besideTabs: { ...state.besideTabs, [scope]: nextTabs },
          };
        }),
      mergeAllLeft: (scope) => {
        let active: string | null = null;
        set((state) => {
          active = state.beside[scope] ?? state.besideTabs[scope]?.[0] ?? null;
          if (!(scope in state.beside) && !(scope in state.besideTabs)) return state;
          const { [scope]: _old, ...others } = state.beside;
          const { [scope]: _oldTabs, ...otherTabs } = state.besideTabs;
          return { beside: others, besideTabs: otherTabs };
        });
        return active;
      },
      swapBesideTab: (scope, leftTabId) => {
        let oldRight: string | null = null;
        set((state) => {
          const existing = state.besideTabs[scope] ?? (state.beside[scope] ? [state.beside[scope]!] : []);
          oldRight = state.beside[scope] ?? existing[0] ?? null;
          if (!oldRight || oldRight === leftTabId) return state;
          const nextTabs = existing.map((id) => (id === oldRight ? leftTabId : id));
          if (!nextTabs.includes(leftTabId)) nextTabs.push(leftTabId);
          return {
            beside: { ...state.beside, [scope]: leftTabId },
            besideTabs: { ...state.besideTabs, [scope]: nextTabs },
          };
        });
        return oldRight;
      },
      setBesideWidth: (scope, width) => set((state) => ({ besideWidth: { ...state.besideWidth, [scope]: width } })),
      setPanelSheet: (panelSheet) => set({ panelSheet }),
      setHomePanel: (homePanel) => set({ homePanel }),
      moveFiles: (filesAt, open) => set((state) => ({ filesAt, files: { ...state.files, [state.filesAt]: open } })),
    }),
    {
      name: "multica_fork_frame",
      partialize: ({ places, side, beside, besideTabs, besideWidth, homePanel, filesAt, files }) => ({
        places,
        side,
        beside,
        besideTabs,
        besideWidth,
        homePanel,
        filesAt,
        files,
      }),
    },
  ),
);

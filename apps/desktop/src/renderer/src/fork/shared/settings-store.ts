// What the person chose in the settings, as the main process has it.

import { create } from "zustand";
import { DEFAULT_FORK_SETTINGS, type ForkSettings } from "@shared/fork-settings";

export const useForkSettings = create<ForkSettings>()(() => DEFAULT_FORK_SETTINGS);

const api = () => window.desktopAPI.forkWorkbench.settings;

let started = false;

/** Safe to call again. */
export function followForkSettings(): void {
  if (started) return;
  started = true;
  const show = (settings: ForkSettings) => useForkSettings.setState(settings);
  api().onChange(show);
  void api().get().then(show);
}

/** Shown at once, and put back when it could not be saved. */
export async function changeForkSettings(patch: Partial<ForkSettings>): Promise<void> {
  const before = useForkSettings.getState();
  useForkSettings.setState(patch);
  try {
    await api().set(patch);
  } catch (error) {
    useForkSettings.setState(before);
    throw error;
  }
}

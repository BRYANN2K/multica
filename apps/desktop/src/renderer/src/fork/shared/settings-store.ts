// What the person chose in the settings, as the main process has it.

import { create } from "zustand";
import { toast } from "sonner";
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

export function changeForkSettings(patch: Partial<ForkSettings>): void {
  const before = useForkSettings.getState();
  useForkSettings.setState(patch);
  api().set(patch).catch((error: Error) => {
    useForkSettings.setState(before);
    toast.error("The setting was not saved", { description: error.message });
  });
}

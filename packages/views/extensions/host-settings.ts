import type { ComponentType } from "react";

/**
 * A settings page only the host knows, such as Desktop's for what runs on the
 * computer. The settings navigation, its search and the command menu list it
 * with the others.
 */
export interface HostSettingsPage {
  value: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  /** Under the integrations of the workspace, or with this device. */
  group: "connections" | "device";
  description: string;
  keywords?: readonly string[];
  /** Rows search can go to, by their anchor. */
  rows: readonly { anchor: string; title: string; description?: string; keywords?: readonly string[] }[];
  Content: ComponentType;
}

const NO_PAGES: readonly HostSettingsPage[] = [];

let useRegistered = () => NO_PAGES;

/**
 * Called once at app start, before the first render. The host gives a hook, so
 * that its pages are named in the language of the app.
 */
export function registerHostSettings(usePages: () => readonly HostSettingsPage[]): void {
  useRegistered = usePages;
}

export function useHostSettings(): readonly HostSettingsPage[] {
  return useRegistered();
}


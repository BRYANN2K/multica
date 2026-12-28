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

let pages = NO_PAGES;

/** Called once at app start, before the first render. */
export function registerHostSettings(next: readonly HostSettingsPage[]): void {
  pages = next;
}

export function getHostSettings(): readonly HostSettingsPage[] {
  return pages;
}

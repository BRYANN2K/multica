import type { ComponentType } from "react";
import type { IconComponent } from "@multica/ui/icons";

/** A page only the host has, listed in the sidebar and the command menu. */
export interface HostNavPage {
  /** Its path in the workspace. */
  path: string;
  label: string;
  icon: IconComponent;
  keywords?: readonly string[];
  /** Set to false for a page opened from another one: only the command menu lists it. */
  sidebar?: boolean;
  /** Shown at the end of its row. */
  Badge?: ComponentType;
}

const NO_PAGES: readonly HostNavPage[] = [];

let useRegistered = () => NO_PAGES;

/** Called once at app start, before the first render, with a hook: the pages are named in the language of the app. */
export function registerHostNav(usePages: () => readonly HostNavPage[]): void {
  useRegistered = usePages;
}

export function useHostNav(): readonly HostNavPage[] {
  return useRegistered();
}

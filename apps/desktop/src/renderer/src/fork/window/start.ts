// What the shell owes the home: the rules that only hold in the full window,
// and what the app opens on. Only a cold start decides that, and a page that
// was asked for (a link, a notification) wins over it.

import { useEffect, useLayoutEffect, useState } from "react";
import { getCurrentSlug, subscribeToCurrentSlug } from "@multica/core/platform";
import { useWindowStore } from "@multica/core/window";
import { setHomeLeads } from "@/stores/home-url";
import { adoptComposeDraft } from "@/stores/issue-tabs";
import { useTabStore } from "@/stores/tab-store";
import { useHomeFiles, useOnHome } from "./frame";
import { goHome } from "./home";

// Kept for as long as the window: reloading the page is not a new start.
const OPENED = "multica_window_opened";

let asked = false;

export function pageAsked(): void {
  asked = true;
}

/** The first window of a run, not one opened for a workspace or a page. */
function coldStart(): boolean {
  const context = window.desktopAPI?.windowContext;
  if (context && (context.kind !== "main" || context.workspaceSlug)) return false;
  if (window.sessionStorage.getItem(OPENED)) return false;
  window.sessionStorage.setItem(OPENED, "1");
  return true;
}

export function useHomeFrame(slug: string | null, framed: boolean): void {
  const onHome = useOnHome();
  useHomeFiles(framed && onHome);

  useLayoutEffect(() => {
    setHomeLeads(framed);
    // Which layout it is can only be told once the workspace is known.
    if (slug) useTabStore.getState().setWindowed(framed);
    return () => setHomeLeads(false);
  }, [slug, framed]);

  // Drafts follow the workspace: read them once it is the one on screen.
  useEffect(() => {
    if (!slug || !framed) return;
    const adopt = () => {
      if (getCurrentSlug() === slug) adoptComposeDraft(slug);
    };
    adopt();
    return subscribeToCurrentSlug(() => queueMicrotask(adopt));
  }, [slug, framed]);

  const [cold] = useState(coldStart);
  const [decided, setDecided] = useState(!cold);
  useEffect(() => {
    if (decided || !slug) return;
    setDecided(true);
    if (framed && !asked && useWindowStore.getState().start === "home") goHome();
  }, [decided, slug, framed]);
}

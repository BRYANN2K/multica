// Ctrl+Tab: the pages read lately. Held Ctrl keeps the list open, each Tab goes
// one further, releasing Ctrl goes there. Escape leaves things as they are.

import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import { ResourceLeadingVisual, useTabPresentation } from "@multica/views/layout";
import { browsingHistoryKeyForUrl, useTabStore } from "@/stores/tab-store";
import { isToolUrl } from "@/stores/window-tabs";

const SHOWN = 12;

interface Recent {
  url: string;
  title: string;
}

/** The pages read lately, the one on screen first, and where to start in them. */
export function recentPages(): { pages: Recent[]; start: number } {
  const { activeWorkspaceSlug: slug, byWorkspace } = useTabStore.getState();
  const group = slug ? byWorkspace[slug] : undefined;
  if (!group) return { pages: [], start: 0 };
  const pages = group.browsingHistory
    .filter((url) => !isToolUrl(url))
    .slice(0, SHOWN)
    .map((url) => ({ url, title: group.browsingHistoryTitles[browsingHistoryKeyForUrl(url)] ?? "" }));
  const front = group.tabs.find((tab) => tab.id === group.activeTabId);
  // From a page, the first press goes to the one before; from a tool, back to the page.
  const onFirst = !!front && !!pages[0] && browsingHistoryKeyForUrl(front.url) === browsingHistoryKeyForUrl(pages[0].url);
  return { pages, start: onFirst && pages.length > 1 ? 1 : 0 };
}

function Row({ page, chosen, onPick }: { page: Recent; chosen: boolean; onPick: () => void }) {
  const { visual, title } = useTabPresentation(page.url, page.title, { fetch: true });
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (chosen) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [chosen]);
  return (
    <button
      ref={ref}
      type="button"
      role="option"
      aria-selected={chosen}
      tabIndex={-1}
      onClick={onPick}
      className={cn(
        "flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-body text-foreground hover:bg-surface-hover",
        chosen && "bg-surface-selected",
      )}
    >
      <ResourceLeadingVisual visual={visual} />
      <span className="min-w-0 flex-1 truncate">{title}</span>
    </button>
  );
}

export function RecentSwitcher() {
  const { t } = useT("window");
  const [state, setState] = useState<{ pages: Recent[]; at: number } | null>(null);
  const held = useRef(state);
  held.current = state;

  useEffect(() => {
    const set = (next: typeof state) => {
      held.current = next;
      setState(next);
    };
    const go = (page: Recent | undefined) => {
      set(null);
      if (page) useTabStore.getState().navigateActiveSession(page.url);
    };
    const down = (event: KeyboardEvent) => {
      const now = held.current;
      if (event.key === "Tab" && event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? -1 : 1;
        if (now) return set({ ...now, at: (now.at + step + now.pages.length) % now.pages.length });
        const { pages, start } = recentPages();
        if (pages.length > 0) set({ pages, at: event.shiftKey ? pages.length - 1 : start });
        return;
      }
      if (!now) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        set(null);
      } else if (event.key === "Enter") {
        event.preventDefault();
        go(now.pages[now.at]);
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.key === "Control" && held.current) go(held.current.pages[held.current.at]);
    };
    const leave = () => set(null);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", leave);
    };
  }, []);

  return (
    <Dialog open={!!state} onOpenChange={(open) => !open && setState(null)}>
      <DialogContent showCloseButton={false} className="gap-1 p-2 sm:max-w-md">
        <DialogHeader className="px-2 py-1">
          <DialogTitle className="text-caption font-semibold text-muted-foreground">{t(($) => $.recent.title)}</DialogTitle>
        </DialogHeader>
        <div role="listbox" aria-label={t(($) => $.recent.title)} className="max-h-96 overflow-y-auto">
          {state?.pages.map((page, index) => (
            <Row
              key={page.url}
              page={page}
              chosen={index === state.at}
              onPick={() => {
                setState(null);
                useTabStore.getState().navigateActiveSession(page.url);
              }}
            />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

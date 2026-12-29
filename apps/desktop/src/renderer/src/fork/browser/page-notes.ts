import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useT } from "@multica/views/i18n";
import type { ForkBrowserTabAnnotation } from "@shared/fork-workbench";

type Notes = ForkBrowserTabAnnotation[];

/** The notes of a tab, kept on this machine until they are sent or deleted. */
export function usePageNotes(tabId: string): [Notes, (change: (notes: Notes) => Notes) => void] {
  const { t } = useT("workbench");
  const api = window.desktopAPI.forkWorkbench;
  const [notes, setNotes] = useState<Notes>([]);
  // Saving before what was kept is read would erase it.
  const loaded = useRef(false);

  const save = useCallback(
    (next: Notes) =>
      api
        .syncBrowserAnnotations(tabId, next)
        .catch((error: unknown) =>
          toast.error(t(($) => $.browser.notes_not_saved), { description: error instanceof Error ? error.message : undefined }),
        ),
    [api, tabId, t],
  );
  const latest = useRef({ notes, save });
  latest.current = { notes, save };

  useEffect(() => {
    let gone = false;
    const show = (kept: Notes) => {
      if (gone) return;
      loaded.current = true;
      const { notes: taken, save } = latest.current;
      setNotes([...kept, ...taken]);
      if (taken.length) void save([...kept, ...taken]);
    };
    api.readBrowserAnnotations(tabId).then(show, () => show([]));
    return () => void (gone = true);
  }, [api, tabId]);

  const change = useCallback(
    (update: (notes: Notes) => Notes) => {
      const next = update(notes);
      setNotes(next);
      if (loaded.current) void save(next);
    },
    [notes, save],
  );
  return [notes, change];
}

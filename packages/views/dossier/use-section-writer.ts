"use client";

/**
 * Small writes to one section, such as a kept finding or a chosen option. Each
 * is a change of the text as it is, so one made on words that moved meanwhile
 * is done again on the new ones and undoes nobody's. They leave one at a time.
 */

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { clientErrorMessage } from "@multica/core/api";
import { sectionConflict, useWriteDossierSection } from "@multica/core/dossier/queries";
import type { IssueDossierSection } from "@multica/core/dossier/schema";
import { useT } from "../i18n";

type Change = (body: string) => string;
const TRIES = 4;

export function useSectionWriter(issueId: string, section: Pick<IssueDossierSection, "key" | "body" | "version">) {
  const { t } = useT("dossier");
  const { mutateAsync } = useWriteDossierSection(issueId);
  const known = useRef({ body: section.body, version: section.version });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  /** What the screen shows ahead of the server. */
  const [ahead, setAhead] = useState<string | null>(null);

  useEffect(() => {
    if (waiting.current > 0) return;
    known.current = { body: section.body, version: section.version };
    setAhead(null);
  }, [section.body, section.version]);

  const write = async (change: Change) => {
    for (let attempt = 1; ; attempt++) {
      const next = change(known.current.body);
      if (next === known.current.body) return;
      try {
        const saved = await mutateAsync({ key: section.key, content: next, base_version: known.current.version });
        known.current = { body: saved.body, version: saved.version };
        return;
      } catch (error) {
        const now = sectionConflict(error);
        if (!now || attempt === TRIES) throw error;
        known.current = { body: now.content, version: now.version };
      }
    }
  };

  /** Resolves to whether it was saved; a failure is said here and the text goes back. */
  const change = (next: Change): Promise<boolean> => {
    setAhead((shown) => next(shown ?? known.current.body));
    waiting.current += 1;
    const done = queue.current.then(() => write(next)).then(
      () => true,
      (error: unknown) => {
        toast.error(t(($) => $.view.save_failed), { description: clientErrorMessage(error) });
        return false;
      },
    );
    queue.current = done.then(() => {
      waiting.current -= 1;
      if (waiting.current === 0) setAhead(known.current.body);
    });
    return done;
  };

  return { body: ahead ?? section.body, change };
}

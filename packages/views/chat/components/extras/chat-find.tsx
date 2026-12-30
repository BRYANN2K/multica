"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { AnimatePresence } from "motion/react";
import type { ChatMessage } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../../../i18n";
import { FindBar } from "../../../issues/components/find-bar";
import { useInPageFind, type InPageFindUnit } from "../../../issues/hooks/use-in-page-find";
import type { ChatAnnotationPagesSource } from "../use-chat-annotations";
import { CHAT_FIND_EVENT } from "./find-request";
import { chatFindUnits } from "./find-units";

const REVEAL_FRAMES = 30;

/**
 * Find in this chat. Rows out of sight are searched from their text, and older
 * pages are read while a search is open, so nothing said is missed.
 */
export function ChatFind({
  stageRef,
  sessionId,
  messages,
  revealRef,
  source,
  enabled,
}: {
  stageRef: RefObject<HTMLElement | null>;
  sessionId: string | null;
  messages: readonly ChatMessage[];
  revealRef: RefObject<((messageId: string) => boolean) | null>;
  source: ChatAnnotationPagesSource | null | undefined;
  enabled: boolean;
}) {
  const { t } = useT("chat");
  const [container, setContainer] = useState<HTMLElement | null>(null);
  // The list mounts after its skeleton and is replaced on a chat switch.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- every render: the list is another component's DOM
  useEffect(() => {
    const found = stageRef.current?.querySelector<HTMLElement>("[data-tab-scroll-root]") ?? null;
    if (found !== container) setContainer(found);
  });

  const units = useMemo(() => {
    let built: InPageFindUnit[] | null = null;
    return () => (built ??= chatFindUnits(messages));
  }, [messages]);
  const reveal = useCallback(
    (unit: InPageFindUnit, done: () => void) => {
      revealRef.current?.(unit.key);
      let frames = 0;
      let frame = requestAnimationFrame(function wait() {
        if (container?.querySelector(`[data-find-unit="${unit.key}"]`) || ++frames > REVEAL_FRAMES) done();
        else frame = requestAnimationFrame(wait);
      });
      return () => cancelAnimationFrame(frame);
    },
    [container, revealRef],
  );
  const virtual = useMemo(
    () => ({
      root: () => container?.querySelector<HTMLElement>("[data-chat-virtual-list]") ?? null,
      units,
      reveal,
    }),
    [container, units, reveal],
  );
  const find = useInPageFind({ container, contentKey: messages.length, enabled, virtual });

  const openRef = useRef(find.openFind);
  openRef.current = find.openFind;
  useEffect(() => {
    const onRequest = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== sessionId) return;
      openRef.current();
      requestAnimationFrame(() => find.inputRef.current?.select());
    };
    window.addEventListener(CHAT_FIND_EVENT, onRequest);
    return () => window.removeEventListener(CHAT_FIND_EVENT, onRequest);
  }, [sessionId, find.inputRef]);

  const searching = find.open && find.query.trim().length > 0;
  const [failed, setFailed] = useState(false);
  const hasOlder = source?.hasNextPage ?? false;
  const fetchOlder = source?.fetchNextPage;
  const pages = source?.pages;
  useEffect(() => {
    if (!searching || failed || !hasOlder || !fetchOlder) return;
    let active = true;
    void fetchOlder({ cancelRefetch: false }).then((result) => {
      if (active && result.isFetchNextPageError) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [searching, failed, hasOlder, fetchOlder, pages]);

  const count = messages.length;
  return (
    <AnimatePresence>
      {find.open && (
        <div data-find-ignore className="absolute top-2 right-4 z-20 flex max-w-[calc(100%-2rem)] flex-col items-end gap-1">
          <FindBar find={find} placeholder={t(($) => $.find.placeholder)} />
          <div role="status" className="flex items-center gap-2 rounded-md bg-popover px-2 py-1 text-micro text-muted-foreground shadow-menu">
            <span>
              {!hasOlder
                ? t(($) => $.find.covered_all, { count })
                : failed
                  ? t(($) => $.find.covered_failed, { count })
                  : searching
                    ? t(($) => $.find.covered_loading, { count })
                    : t(($) => $.find.covered_loaded, { count })}
            </span>
            {hasOlder && failed && (
              <Button variant="link" size="xs" onClick={() => setFailed(false)}>
                {t(($) => $.find.retry)}
              </Button>
            )}
          </div>
        </div>
      )}
    </AnimatePresence>
  );
}

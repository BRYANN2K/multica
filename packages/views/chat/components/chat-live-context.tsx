"use client";

/**
 * Context a surface keeps current beside a conversation (what is selected
 * there), attached by the composer to each message as one Markdown link line.
 */
import { useCallback, useSyncExternalStore } from "react";
import { getCurrentWsId } from "@multica/core/platform";
import { Button } from "@multica/ui/components/ui/button";
import { Scan, X } from "@multica/ui/icons";
import { titleLinkPayload } from "../../common/title-link";
import { CollapsibleSlot } from "./collapsible-slot";
import { escapeMarkdownLabel } from "../../editor/utils/escape-markdown-label";
import { useT } from "../../i18n";

export interface ChatLiveContext {
  key: string;
  label: string;
  detail?: string;
  href: string;
}

// In memory only: which conversations had it removed, and which documents have
// already gone out with a message.
const removed = new Set<string>();
const sentDocuments = new Set<string>();
const listeners = new Set<() => void>();

const conversationKey = (draftKey: string) => `${getCurrentWsId()}:${draftKey}`;

function setRemoved(key: string, value: boolean) {
  if (removed.has(key) === value) return;
  if (value) removed.add(key);
  else removed.delete(key);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function resetLiveContextMemory() {
  removed.clear();
  sentDocuments.clear();
}

function httpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

// Parentheses would end a Markdown destination early.
const encodeParens = (value: string) => value.replace(/\(/g, "%28").replace(/\)/g, "%29");

// A selection lives in the query; origin + path names the document.
const documentOf = (url: URL) => encodeParens(`${url.origin}${url.pathname}`);

// A first line that is one Markdown link, maybe with detail, then a blank line or the end.
const LEADING_LINK = /^\[(?:\\.|[^\]\\\n])*\]\(<?([^)\s>]+)>?\)[^\n]*(?:\n[ \t]*\n|\n?$)/;

/**
 * Whether a draft already starts with a context line, as one restored after a
 * cancel or a failure, or recalled from history, does.
 */
function carriesLine(draft: string, current: URL): boolean {
  const href = LEADING_LINK.exec(draft)?.[1];
  const url = href ? httpUrl(href) : null;
  if (!url) return false;
  const document = documentOf(url);
  return document === documentOf(current) || sentDocuments.has(document);
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function contextLine(context: ChatLiveContext, url: URL): string {
  const link = titleLinkPayload(oneLine(context.label), encodeParens(url.href)).text;
  const detail = context.detail ? oneLine(context.detail) : "";
  return detail ? `${link} ${escapeMarkdownLabel(detail).replace(/</g, "\\<")}` : link;
}

/**
 * The composer's view of a live context: what the next message will carry, and
 * the person's choice to leave it out of this conversation.
 */
export function useLiveContext(
  liveContext: ChatLiveContext | null | undefined,
  draftKey: string,
  draft: string,
) {
  const url = liveContext ? httpUrl(liveContext.href) : null;
  const off = useSyncExternalStore(
    subscribe,
    useCallback(() => removed.has(conversationKey(draftKey)), [draftKey]),
    () => false,
  );
  const context = liveContext && url && !carriesLine(draft, url) ? liveContext : null;

  return {
    /** What to show as a pill; null when the next message will not carry it. */
    attached: off ? null : context,
    /** Whether to offer putting it back. */
    canRestore: off && !!context,
    remove: () => setRemoved(conversationKey(draftKey), true),
    restore: () => setRemoved(conversationKey(draftKey), false),
    /**
     * Freezes the context for one send: `apply` puts its line ahead of the
     * text, `adopt` carries a removal over to the session a new chat became.
     */
    atSend() {
      const line = !off && context && url ? contextLine(context, url) : null;
      const from = conversationKey(draftKey);
      return {
        apply(content: string) {
          if (!line || !url) return content;
          sentDocuments.add(documentOf(url));
          return `${line}\n\n${content}`;
        },
        adopt(sessionKeys: readonly string[] = []) {
          const targets = sessionKeys.map(conversationKey).filter((key) => key !== from);
          if (!off || targets.length === 0) return;
          for (const key of targets) setRemoved(key, true);
          setRemoved(from, false);
        },
      };
    },
  };
}

export function ChatLiveContextPill({
  context,
  onRemove,
}: {
  context: ChatLiveContext;
  onRemove: () => void;
}) {
  const { t } = useT("chat");
  return (
    <div className="flex min-w-0 items-center px-3 pt-3">
      <span
        data-slot="chat-live-context"
        className="inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-lg bg-surface-raised pr-1 pl-2 text-caption ring-1 ring-surface-border"
      >
        <Scan aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span dir="auto" className="min-w-0 truncate font-medium text-foreground">{context.label}</span>
        {context.detail && (
          <span dir="auto" className="min-w-0 truncate text-muted-foreground">{context.detail}</span>
        )}
        <button
          type="button"
          onClick={onRemove}
          aria-label={t(($) => $.input.live_context_remove)}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
        >
          <X aria-hidden className="size-3" />
        </button>
      </span>
    </div>
  );
}

export function ChatLiveContextRestore({ onRestore }: { onRestore: () => void }) {
  const { t } = useT("chat");
  return (
    <div className="flex min-w-0 items-center px-3 pt-3">
      <Button type="button" variant="ghost" size="xs" onClick={onRestore} className="text-muted-foreground">
        <Scan aria-hidden />
        {t(($) => $.input.live_context_restore)}
      </Button>
    </div>
  );
}

/** The pill, or the way to put it back, at the top of a composer. */
export function ChatLiveContextSlot({ live }: { live: ReturnType<typeof useLiveContext> }) {
  return (
    <CollapsibleSlot slotKey="chat-live-context-slot" visible={!!live.attached || live.canRestore}>
      {live.attached ? (
        <ChatLiveContextPill context={live.attached} onRemove={live.remove} />
      ) : (
        live.canRestore && <ChatLiveContextRestore onRestore={live.restore} />
      )}
    </CollapsibleSlot>
  );
}

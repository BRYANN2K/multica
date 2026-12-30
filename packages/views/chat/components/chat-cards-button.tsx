"use client";

import { useMemo } from "react";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { FileText } from "@multica/ui/icons";
import type { ChatMessage } from "@multica/core/types";
import { useT } from "../../i18n";
import { useIssuePeekActions, useIssuePeekId } from "../../issues/surface/peek-context";
import { mentionedIssueIds } from "../lib/mentioned-issues";

/** Opens the cards this chat talks about beside it, newest first. Hidden while there is none. */
export function ChatCardsButton({ messages }: { messages: readonly ChatMessage[] }) {
  const { t } = useT("chat");
  const peek = useIssuePeekActions();
  const open = useIssuePeekId();
  const ids = useMemo(() => mentionedIssueIds(messages), [messages]);
  if (!peek || ids.length === 0) return null;
  const shown = open !== null && ids.includes(open);
  return (
    <IconButton
      label={t(($) => $.header.cards, { count: ids.length })}
      tooltipSide="bottom"
      aria-pressed={shown}
      className={shown ? "text-foreground" : "text-muted-foreground"}
      // The panel steps through the others with its arrows.
      onClick={() => (shown ? peek.close() : peek.open(ids[ids.length - 1]!))}
    >
      <FileText className="h-4 w-4" />
    </IconButton>
  );
}

import type { ChatMessage } from "@multica/core/types";
import { markdownSearchText } from "../../../issues/utils/markdown-search-text";
import type { InPageFindUnit } from "../../../issues/hooks/use-in-page-find";

const texts = new WeakMap<ChatMessage, string>();

/** A message whose body carries `data-find-unit`, so a match can be reached. */
export const isFindable = (message: ChatMessage) =>
  !message.failure_reason && (!message.message_kind || message.message_kind === "message");

/** What can be searched without rendering it, in reading order. */
export function chatFindUnits(messages: readonly ChatMessage[]): InPageFindUnit[] {
  return messages.filter(isFindable).map((message) => {
    let text = texts.get(message);
    if (text === undefined) {
      text = markdownSearchText(message.content).toLowerCase();
      texts.set(message, text);
    }
    return { key: message.id, text };
  });
}

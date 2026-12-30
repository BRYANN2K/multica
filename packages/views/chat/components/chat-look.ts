import { createContext, use } from "react";

/**
 * How a conversation is drawn. The Chat page has room for a quiet reading
 * column; the floating window and a project's chat keep the compact one.
 */
export type ChatLook = "page" | "compact";

export const ChatLookContext = createContext<ChatLook>("compact");

export function useChatLook(): ChatLook {
  return use(ChatLookContext);
}

/**
 * The Chat page's reading column: 736px, unless the person chose a page width
 * in Appearance. Set on the page's `@container`, read by `CHAT_COLUMN`.
 */
export const CHAT_PAGE_COLUMN = "[--chat-column-max:var(--content-max-width,46rem)]";

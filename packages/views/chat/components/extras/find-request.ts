/** The header's find button asks the conversation under it to open its bar. */
export const CHAT_FIND_EVENT = "multica:chat-find";

export const requestChatFind = (sessionId: string) =>
  window.dispatchEvent(new CustomEvent(CHAT_FIND_EVENT, { detail: sessionId }));

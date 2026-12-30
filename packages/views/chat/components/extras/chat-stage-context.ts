"use client";

import { createContext, type RefObject } from "react";
import type { ChatMessage } from "@multica/core/types";
import type { ChoiceOffer } from "./choice-offer";

/** The conversation a choice, a selection or `/watch` acts on. */
export interface ChatStage {
  sessionId: string | null;
  projectId: string | null;
  /** The choice named by the digit the message box holds alone. */
  typed: number | null;
  setTyped: (typed: number | null) => void;
  offerRef: RefObject<ChoiceOffer | null>;
  insertIntoDraft: (content: string) => void;
  /** Posts a message as the person. Null where nothing can be sent. */
  say: ((text: string) => void) | null;
}

export const ChatStageContext = createContext<ChatStage | null>(null);
export const ChatMessagesContext = createContext<readonly ChatMessage[]>([]);

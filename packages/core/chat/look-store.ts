"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "../platform";

interface ChatLookState {
  /** The place drawn behind the first message of a chat. */
  firstScene: boolean;
  setFirstScene: (on: boolean) => void;
  /** Agents shown as bodies of light in their chats. Off, their pictures come back. */
  souls: boolean;
  setSouls: (on: boolean) => void;
}

/** What each person chose to see in their chats, on this device. */
export const useChatLookStore = create<ChatLookState>()(
  persist(
    (set) => ({
      firstScene: true,
      setFirstScene: (firstScene) => set({ firstScene }),
      souls: true,
      setSouls: (souls) => set({ souls }),
    }),
    { name: "multica_chat_look", storage: createJSONStorage(() => defaultStorage) },
  ),
);

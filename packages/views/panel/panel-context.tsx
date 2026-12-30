"use client";

import { createContext, useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import type { PanelBlock, PanelPlace } from "@multica/core/panel";
import { issueDetailOptions } from "@multica/core/issues/queries";
import type { Agent } from "@multica/core/types";

export interface PanelContextValue {
  wsId: string;
  place: PanelPlace;
  /** The main agent: header, requests and buttons go to it. */
  agent: Agent | null;
  /** Posts a message to the main agent's chat. Rejects when it did not leave. */
  say: (content: string) => Promise<void>;
}

const Context = createContext<PanelContextValue | null>(null);
export const PanelContextProvider = Context.Provider;

export function usePanelContext(): PanelContextValue {
  const value = useContext(Context);
  if (!value) throw new Error("usePanelContext outside the panel");
  return value;
}

export function configText(block: PanelBlock, key: string): string | null {
  const value = block.config?.[key];
  return typeof value === "string" && value.trim() ? value : null;
}

/** The task a block is about: the one its recipe names, else the one of the place. */
export function useBlockIssueId(block: PanelBlock): string | null {
  const { place } = usePanelContext();
  return configText(block, "issue_id") ?? (place.kind === "issue" ? place.id : null);
}

export function useBlockIssue(block: PanelBlock) {
  const { wsId } = usePanelContext();
  const id = useBlockIssueId(block);
  const { data } = useQuery({ ...issueDetailOptions(wsId, id ?? ""), enabled: !!id });
  return id ? (data ?? null) : null;
}

export function useBlockSessionId(block: PanelBlock): string | null {
  const { place } = usePanelContext();
  return configText(block, "session_id") ?? (place.kind === "chat" ? place.id : null);
}

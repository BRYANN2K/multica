import { createContext, useContext } from "react";
import type { IssueStatus } from "@multica/core/types";

/** A linked issue as its tracker shows it now. */
export interface PanelTicket {
  key: string;
  id: string;
  url: string;
  /** Null while it cannot be read. */
  ticket: { title: string; state: { name: string; kind: IssueStatus } } | null;
}

/** Given by a host that holds the tracker accounts. It is a hook: give one for its whole life. */
export type UsePanelTickets = (issueId: string) => { tickets: PanelTicket[] };

const Context = createContext<UsePanelTickets | null>(null);
export const PanelTicketsProvider = Context.Provider;
export const usePanelTickets = () => useContext(Context);

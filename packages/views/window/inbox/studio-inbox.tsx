"use client";

/**
 * The Inbox of the Studio frame: what waits for a decision. Notifications keep
 * their own page, behind the same address with a view or a task named.
 */

import type { ReactNode } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIsGuest } from "@multica/core/permissions";
import { useNavigation } from "../../navigation";
import { DecisionInbox } from "./decision-inbox";

export function StudioInbox({ inbox }: { inbox: ReactNode }) {
  const guest = useIsGuest(useWorkspaceId());
  const { searchParams } = useNavigation();
  // Guests read too little to decide anything.
  if (guest || searchParams.has("view") || searchParams.has("issue")) return inbox;
  return <DecisionInbox />;
}

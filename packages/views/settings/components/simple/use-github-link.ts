"use client";

import { useEffect, useState } from "react";
import { api } from "@multica/core/api";

/**
 * Whether this server can link a person's GitHub account, asked of the server
 * itself. `asking` until it answers; a server that cannot say keeps the button.
 */
export function useGitHubLink(ask: boolean): "asking" | "on" | "off" {
  const [state, setState] = useState<"asking" | "on" | "off">("asking");
  useEffect(() => {
    if (!ask) return;
    let live = true;
    // The address it answers with is only read for `configured`: nothing is opened.
    new Promise<{ configured: boolean }>((resolve) => resolve(api.getMyGitHubConnectURL({ desktop: true })))
      .then(({ configured }) => live && setState(configured ? "on" : "off"))
      .catch(() => live && setState("on"));
    return () => {
      live = false;
    };
  }, [ask]);
  return ask ? state : "on";
}

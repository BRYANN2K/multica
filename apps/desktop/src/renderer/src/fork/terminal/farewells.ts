import { useEffect } from "react";
import { toast } from "sonner";
import { useT } from "@multica/views/i18n";
import { splitTabUrl, useTabStore } from "@/stores/tab-store";
import { useDelayName } from "../shared/delay-name";
import { onTerminalLeft } from "./terminal-registry";

const toastId = (id: string) => `terminal-${id}`;

/** Closing the tab of a running command says so, and offers the tab back. */
export function useFarewells(): void {
  const { t } = useT("workbench");
  const delayName = useDelayName();
  useEffect(
    () =>
      onTerminalLeft({
        left: ({ id, program, url, seconds }) =>
          toast(t(($) => $.terminal.left, { program }), {
            id: toastId(id),
            description: t(($) => $.terminal.left_stops_in, { delay: delayName(seconds) }),
            duration: seconds * 1000,
            action: { label: t(($) => $.terminal.reopen), onClick: () => reopen(url) },
          }),
        settled: (id) => toast.dismiss(toastId(id)),
      }),
    [t, delayName],
  );
}

function reopen(url: string): void {
  const { activeWorkspaceSlug, openTab, switchWorkspace } = useTabStore.getState();
  const slug = splitTabUrl(url).pathname.split("/")[1]!;
  if (slug === activeWorkspaceSlug) openTab(url, "", { activate: true });
  else switchWorkspace(slug, url);
}

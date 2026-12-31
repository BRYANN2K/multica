"use client";

import { useState } from "react";
import { useFactoryUiStore } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import { useNavigation } from "../navigation";
import { taskScreen, type TaskScreen } from "./task-plan-model";

/** The screen as it was when the dialog opened: it does not change under the person. */
export function useTaskScreen(data: Record<string, unknown> | null | undefined): TaskScreen {
  const wsId = useWorkspaceId();
  const navigation = useNavigation();
  const remembered = useFactoryUiStore((s) => s.workflow[wsId]);
  const storedLayout = useFactoryUiStore((s) => s.layout[wsId]);
  const [screen] = useState(() => {
    const read = taskScreen({
      // A host without an address (an embedded dialog) has no screen to read.
      pathname: navigation.pathname ?? "",
      searchParams: new URLSearchParams(navigation.searchParams),
      openProjectId: navigation.openProjectId,
      remembered,
      storedLayout,
    });
    const named = typeof data?.workflow_id === "string" ? data.workflow_id : undefined;
    return named ? { ...read, factoryId: named } : read;
  });
  return screen;
}

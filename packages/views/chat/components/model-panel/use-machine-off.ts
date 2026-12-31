import { useSetChatSessionModel } from "@multica/core/chat/mutations";
import { useDraftChatModel } from "@multica/core/chat/model";
import { useWorkspaceId } from "@multica/core/hooks";
import type { Agent } from "@multica/core/types";
import { toast } from "sonner";
import { useT } from "../../../i18n";
import { machineLabels } from "./choices";
import { useDiscussionModel } from "./use-discussion-model";

/**
 * The machine a discussion's own model is on, when it cannot answer now, and the
 * way back to the agent's model. Null when there is nothing to wait for.
 */
export function useMachineOff(agent: Agent | null, sessionId: string | null) {
  const { t } = useT("agents");
  const wsId = useWorkspaceId();
  const { override, runtimes } = useDiscussionModel(agent, sessionId);
  const { mutateAsync: storeChoice } = useSetChatSessionModel();
  const setDraft = useDraftChatModel((s) => s.setDraft);
  const runtime = override?.runtime_id ? runtimes.find((r) => r.id === override.runtime_id) : undefined;
  if (!runtime || runtime.status === "online") return null;
  return {
    machine: machineLabels(runtimes, null).get(runtime.id) ?? runtime.name,
    revert: () => {
      if (!sessionId) return setDraft(null);
      void storeChoice({ workspaceId: wsId, sessionId, override: null }).catch((e: unknown) =>
        toast.error(e instanceof Error ? e.message : t(($) => $.detail.update_failed_toast)),
      );
    },
  };
}

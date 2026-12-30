// Handing a terminal or a page to an agent. The agent uses the very thing on
// screen, so the person watches it work and can take over.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@multica/core/api";
import { useCreateChatSession } from "@multica/core/chat/mutations";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { isImeComposing } from "@multica/core/utils";
import type { Agent } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { Bot, X } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { ActorAvatar } from "@multica/views/common/actor-avatar";
import { useT } from "@multica/views/i18n";
import type { ForkDriver } from "@shared/fork-workbench";
import { Picker } from "./picker";
import { useWorkbenchStore } from "./workbench-store";

export interface AgentConversation {
  agentId: string;
  sessionId: string;
}

export function useAgents(): Agent[] {
  const { data = [] } = useQuery(agentListOptions(useWorkspaceId()));
  return data.filter((agent) => !agent.archived_at);
}

export function AgentPicker({ agents, onPick }: { agents: Agent[]; onPick: (agentId: string) => void }) {
  const { t } = useT("workbench");
  return (
    <Picker
      label={t(($) => $.agent.hand_to)}
      align="end"
      trigger={
        <IconButton size="icon-xs" label={t(($) => $.agent.hand_to)}>
          <Bot />
        </IconButton>
      }
      placeholder={t(($) => $.agent.hand_placeholder)}
      groups={[{ items: agents.map(({ id, name, description }) => ({ value: id, label: name, detail: description })) }]}
      onPick={onPick}
    />
  );
}

export function DriverControls({ driver, onHold }: { driver: ForkDriver | null; onHold: (held: boolean) => void }) {
  const { t } = useT("workbench");
  if (!driver) return null;
  return (
    <div className="flex shrink-0 items-center gap-2" role="status">
      <span className="text-caption text-muted-foreground">
        {driver.held ? t(($) => $.agent.waiting, { agent: driver.name }) : t(($) => $.agent.driving, { agent: driver.name })}
      </span>
      <Button size="xs" variant="outline" onClick={() => onHold(!driver.held)}>
        {driver.held ? t(($) => $.agent.hand_back) : t(($) => $.agent.take_over)}
      </Button>
    </div>
  );
}

export function HandOver({
  agent,
  message,
  onStarted,
  onClose,
}: {
  agent: Agent;
  /** The request as the agent gets it: the task, and where to do it. */
  message: (task: string) => string;
  onStarted: (chat: AgentConversation) => void;
  onClose: () => void;
}) {
  const { t } = useT("workbench");
  const wsId = useWorkspaceId();
  const projectId = useWorkbenchStore((state) => state.context?.projectId ?? null);
  const lastIssueId = useWorkbenchStore((state) => state.lastIssueId);
  const { data: issue } = useQuery({ ...issueDetailOptions(wsId, lastIssueId ?? ""), enabled: Boolean(lastIssueId) });
  const testing = t(($) => $.agent.test, { issue: issue?.identifier ?? "" });
  const createSession = useCreateChatSession();
  const [task, setTask] = useState("");
  const [starting, setStarting] = useState(false);

  const start = async () => {
    const wanted = task.trim();
    if (!wanted || starting) return;
    setStarting(true);
    try {
      const session = await createSession.mutateAsync({
        workspaceId: wsId,
        agent_id: agent.id,
        title: wanted.slice(0, 80),
        project_id: projectId,
      });
      await api.sendChatMessage(session.id, message(wanted), undefined, {
        workspace: { workspaceId: wsId },
      });
      onStarted({ agentId: agent.id, sessionId: session.id });
      onClose();
    } catch (error) {
      setStarting(false);
      toast.error(t(($) => $.agent.did_not_start, { agent: agent.name }), { description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    <form
      className="flex shrink-0 items-center gap-2 border-b bg-surface-raised px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      <ActorAvatar actorType="agent" actorId={agent.id} size="sm" enableHoverCard={false} profileLink={false} />
      <Input
        value={task}
        onChange={(event) => setTask(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !isImeComposing(event)) onClose();
        }}
        aria-label={t(($) => $.agent.what, { agent: agent.name })}
        placeholder={t(($) => $.agent.what, { agent: agent.name })}
        className="h-7 min-w-0 flex-1 text-label md:text-label"
      />
      {issue && !task ? (
        <Button type="button" size="sm" variant="ghost" onClick={() => setTask(`${testing}: ${issue.title}`)}>
          {testing}
        </Button>
      ) : null}
      <Button type="submit" size="sm" disabled={!task.trim() || starting}>
        {starting ? t(($) => $.agent.starting) : t(($) => $.agent.let, { agent: agent.name })}
      </Button>
      <IconButton size="icon-xs" label={t(($) => $.agent.not_now)} onClick={onClose}>
        <X />
      </IconButton>
    </form>
  );
}

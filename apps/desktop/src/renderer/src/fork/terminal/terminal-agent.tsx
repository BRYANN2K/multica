// Handing a terminal to an agent. The agent types into the very session on
// screen, so the person watches it work and can take over by typing.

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
import { X } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { ActorAvatar } from "@multica/views/common/actor-avatar";
import { useWorkbenchStore } from "../shared/workbench-store";
import type { LiveTerminal, TerminalStatus } from "./terminal-registry";

export function useAgents(): Agent[] {
  const { data = [] } = useQuery(agentListOptions(useWorkspaceId()));
  return data.filter((agent) => !agent.archived_at);
}

/** A program and an agent that share a name belong together: `burner` is Burner's. */
export function agentForProgram(agents: Agent[], program: string): Agent | null {
  const name = program.toLowerCase();
  return (name && agents.find((agent) => agent.name.toLowerCase() === name)) || null;
}

export function handOverMessage(task: string, termId: string, program: string): string {
  return [
    task,
    "",
    "---",
    `Do this in the terminal I have open: \`${termId}\`${program ? `, where \`${program}\` is running` : ""}.`,
    "Use the `multica-terminal` command: `read` the screen, then `keys` and `send`. Do not open another terminal or run the program elsewhere: I am watching this one.",
    "If I start typing, stop and use `wait --control` until I hand it back.",
  ].join("\n");
}

export function DriverControls({ terminal, status }: { terminal: LiveTerminal; status: TerminalStatus }) {
  const { driver } = status;
  if (!driver) return null;
  return (
    <div className="flex shrink-0 items-center gap-2" role="status">
      <span className="text-caption text-muted-foreground">
        {driver.held ? `You have control, ${driver.name} is waiting` : `${driver.name} is driving`}
      </span>
      <Button size="xs" variant="outline" onClick={() => terminal.hold(!driver.held)}>
        {driver.held ? "Hand back" : "Take over"}
      </Button>
    </div>
  );
}

export function HandOver({
  terminal,
  status,
  agent,
  onClose,
}: {
  terminal: LiveTerminal;
  status: TerminalStatus;
  agent: Agent;
  onClose: () => void;
}) {
  const wsId = useWorkspaceId();
  const projectId = useWorkbenchStore((state) => state.context?.projectId ?? null);
  const lastIssueId = useWorkbenchStore((state) => state.lastIssueId);
  const { data: issue } = useQuery({ ...issueDetailOptions(wsId, lastIssueId ?? ""), enabled: Boolean(lastIssueId) });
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
      await api.sendChatMessage(session.id, handOverMessage(wanted, terminal.id, status.program), undefined, {
        workspace: { workspaceId: wsId },
      });
      terminal.setChat({ agentId: agent.id, sessionId: session.id });
      onClose();
    } catch (error) {
      setStarting(false);
      toast.error(`${agent.name} did not start`, { description: error instanceof Error ? error.message : undefined });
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
        aria-label={`What should ${agent.name} do here?`}
        placeholder={`What should ${agent.name} do here?`}
        className="h-7 min-w-0 flex-1 text-label md:text-label"
      />
      {issue && !task ? (
        <Button type="button" size="sm" variant="ghost" onClick={() => setTask(`Test ${issue.identifier}: ${issue.title}`)}>
          Test {issue.identifier}
        </Button>
      ) : null}
      <Button type="submit" size="sm" disabled={!task.trim() || starting}>
        {starting ? "Starting" : `Let ${agent.name} drive`}
      </Button>
      <IconButton size="icon-xs" label="Not now" onClick={onClose}>
        <X />
      </IconButton>
    </form>
  );
}

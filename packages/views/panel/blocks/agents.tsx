"use client";

import { useQuery } from "@tanstack/react-query";
import { agentTaskSnapshotOptions } from "@multica/core/agents";
import { useWorkspacePaths } from "@multica/core/paths";
import { agentListOptions } from "@multica/core/workspace/queries";
import { Users } from "@multica/ui/icons";
import { ActorAvatar } from "../../common/actor-avatar";
import { AppLink } from "../../navigation";
import { useT } from "../../i18n";
import { usePanelContext } from "../panel-context";
import { BlockFrame, ROW_BUTTON, type BlockProps } from "./frame";

export function AgentsBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const { wsId } = usePanelContext();
  const paths = useWorkspacePaths();
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: runs = [] } = useQuery(agentTaskSnapshotOptions(wsId));
  const active = agents.filter((agent) => !agent.archived_at);
  if (active.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.agents)} icon={Users}>
      {active.map((agent) => {
        const running = runs.filter((run) => run.agent_id === agent.id && run.status === "running").length;
        return (
          <AppLink key={agent.id} href={paths.agentDetail(agent.id)} className={`${ROW_BUTTON} min-h-7`}>
            <ActorAvatar actorType="agent" actorId={agent.id} size="sm" showStatusDot profileLink={false} />
            <span className="min-w-0 flex-1 truncate">{agent.name}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{running ? t(($) => $.agents.running, { count: running }) : t(($) => $.agents.idle)}</span>
          </AppLink>
        );
      })}
    </BlockFrame>
  );
}

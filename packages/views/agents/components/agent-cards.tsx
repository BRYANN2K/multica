"use client";

/** The agents of the workspace as one column: who works, as what, and with which model. */

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAgentRuntimeBound, parseModelFallbacks } from "@multica/core/agents";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIsGuest } from "@multica/core/permissions";
import { planDisplayName, runtimeListOptions } from "@multica/core/runtimes";
import type { Agent, AgentRuntime } from "@multica/core/types";
import { agentListOptions } from "@multica/core/workspace/queries";
import { Plus, Repeat } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { modelName } from "../../chat/components/model-panel/recent-models";
import { ActorAvatar } from "../../common/actor-avatar";
import { useT } from "../../i18n";
import { shortModelName } from "../../issues/components/issue-run-timeline";
import { AppLink } from "../../navigation";
import { ProviderLogo } from "../../runtimes/components/provider-logo";
import { StudioLine, StudioSection } from "../../window/studio/lines";

/** The next model takes over when the plan is used up: the agent has one, and was not told otherwise. */
const hasBackup = (agent: Agent) => {
  const { rows, on } = parseModelFallbacks(agent.runtime_config);
  return rows.length > 0 && on.quota;
};

function Model({ agent, runtime }: { agent: Agent; runtime: AgentRuntime | undefined }) {
  const { t } = useT("agents");
  if (!isAgentRuntimeBound(agent)) return <span className="truncate text-warning">{t(($) => $.row.needs_runtime)}</span>;
  if (!runtime) return null;
  // Without a model of its own it runs on its tool's.
  const name = agent.model ? shortModelName(modelName(runtime.provider, agent.model) ?? agent.model) : planDisplayName(runtime.provider, [runtime]);
  return (
    <>
      <ProviderLogo provider={runtime.provider} className="size-4 shrink-0" />
      <span className="truncate" title={agent.model || undefined}>{name}</span>
    </>
  );
}

/** `otherwise` is the table, which knows how to say that there is nobody or that nothing could be read. */
export function AgentCards({ otherwise }: { otherwise: ReactNode }) {
  const { t } = useT("agents");
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const guest = useIsGuest(wsId);
  const list = useQuery(agentListOptions(wsId));
  const { data: runtimes } = useQuery(runtimeListOptions(wsId));
  const agents = (list.data ?? [])
    .filter((agent) => !agent.archived_at)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.name.localeCompare(b.name));
  if (!list.isLoading && agents.length === 0) return otherwise;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-217 flex-col gap-6 px-6 pt-7 pb-16">
        <header className="flex min-w-0 items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-title font-semibold">{t(($) => $.cards.title)}</h1>
            <p className="mt-1 text-label text-muted-foreground">{t(($) => $.cards.lead)}</p>
          </div>
          <Button size="sm" variant="ghost" className="text-muted-foreground" render={<AppLink href={`${paths.agents()}?view=table`} />} nativeButton={false}>
            {t(($) => $.cards.table)}
          </Button>
        </header>
        {list.isLoading ? (
          <div aria-busy className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14 rounded-xl" />
            ))}
          </div>
        ) : (
          <>
            <StudioSection>
              {agents.map((agent) => (
                <StudioLine
                  key={agent.id}
                  href={paths.agentDetail(agent.id)}
                  icon={<ActorAvatar actorType="agent" actorId={agent.id} size="md" profileLink={false} />}
                  label={agent.name}
                  hint={agent.description || undefined}
                  value={<Model agent={agent} runtime={runtimes?.find((runtime) => runtime.id === agent.runtime_id)} />}
                />
              ))}
            </StudioSection>
            <StudioSection title={t(($) => $.cards.plan_empty)}>
              <StudioLine
                icon={<Repeat aria-hidden />}
                label={t(($) => $.cards.backup)}
                hint={t(($) => $.cards.backup_hint)}
                value={t(($) => $.cards.backup_count, { with: agents.filter(hasBackup).length, count: agents.length })}
              />
            </StudioSection>
            {!guest && (
              <Button size="sm" className="self-start" render={<AppLink href={paths.newAgent()} />} nativeButton={false}>
                <Plus aria-hidden />
                {t(($) => $.page.new_agent)}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

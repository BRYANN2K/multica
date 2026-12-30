"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useQuickCreateStore, type QuickCreateActorRef } from "@multica/core/issues/stores/quick-create-store";
import { useModalStore } from "@multica/core/modals";
import { recordProjectUse } from "@multica/core/projects";
import { useActorName } from "@multica/core/workspace/hooks";
import { agentListOptions, squadListOptions } from "@multica/core/workspace/queries";
import type { Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowUp, Plus } from "@multica/ui/icons";
import { useT } from "../../../i18n";
import { useWindowBoard } from "./board-context";

/** Who takes a task described here: the project's lead agent, else the one used last. */
function useMainActor(project: Project | undefined): QuickCreateActorRef | null {
  const wsId = useWorkspaceId();
  const { data: agents = [] } = useQuery(agentListOptions(wsId));
  const { data: squads = [] } = useQuery(squadListOptions(wsId));
  const lastType = useQuickCreateStore((s) => s.lastActorType);
  const lastId = useQuickCreateStore((s) => s.lastActorId);
  const candidates: (QuickCreateActorRef | null)[] = [
    project?.lead_agent_id ? { type: "agent", id: project.lead_agent_id } : null,
    project?.lead_id && project.lead_type === "agent" ? { type: "agent", id: project.lead_id } : null,
    lastType && lastId ? { type: lastType, id: lastId } : null,
  ];
  const usable = (actor: QuickCreateActorRef) =>
    (actor.type === "agent" ? agents : squads).some((a) => a.id === actor.id && !a.archived_at);
  return candidates.find((actor): actor is QuickCreateActorRef => !!actor && usable(actor)) ?? null;
}

/** Describe a task in a sentence and hand it over, without opening the form. */
function QuickCreateBar({ project }: { project?: Project }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const { getActorName } = useActorName();
  const actor = useMainActor(project);
  const [text, setText] = useState("");
  const prompt = text.trim();
  const name = actor ? getActorName(actor.type, actor.id) : null;
  const create = useMutation({
    mutationFn: ({ to, prompt }: { to: QuickCreateActorRef; prompt: string }) =>
      api.quickCreateIssue({
        ...(to.type === "agent" ? { agent_id: to.id } : { squad_id: to.id }),
        prompt,
        project_id: project?.id,
      }),
    onSuccess: (_, { to }) => {
      setText("");
      recordProjectUse(userId, wsId, project?.id);
      useQuickCreateStore.getState().countActorCreate(to.type, to.id);
      toast.success(t(($) => $.create.sent, { agent: getActorName(to.type, to.id) }));
    },
    onError: (error) =>
      toast.error(error instanceof Error && error.message ? error.message : t(($) => $.create.failed)),
  });
  const openForm = () =>
    useModalStore.getState().open("create-issue", {
      ...(prompt ? { initial_description: prompt } : {}),
      ...(project ? { project_id: project.id } : {}),
      ...(actor ? { assignee_type: actor.type, assignee_id: actor.id } : {}),
    });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!prompt || create.isPending) return;
    if (actor) create.mutate({ to: actor, prompt });
    else openForm();
  };
  const placeholder = name ? t(($) => $.create.placeholder, { agent: name }) : t(($) => $.create.placeholder_none);
  return (
    <form
      onSubmit={submit}
      data-slot="quick-create-bar"
      className="flex h-11 w-full max-w-md items-center gap-2 rounded-xl border border-surface-border bg-card pr-2 pl-2 shadow-surface focus-within:border-ring"
    >
      <Button type="button" variant="ghost" size="icon-sm" aria-label={t(($) => $.create.full_form)} onClick={openForm}>
        <Plus />
      </Button>
      <input
        value={text}
        onChange={(event) => setText(event.target.value)}
        aria-label={placeholder}
        placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-muted-foreground"
      />
      <Button
        type="submit"
        size="icon-sm"
        // eslint-disable-next-line no-restricted-syntax -- composer send button, the one round button
        className="rounded-full"
        aria-label={t(($) => $.create.send)}
        disabled={!prompt || create.isPending}
      >
        <ArrowUp />
      </Button>
    </form>
  );
}

/** The bar at the bottom of a surface, in the full-window layout only. */
export function WindowQuickCreate({ projectId }: { projectId?: string }) {
  const board = useWindowBoard();
  if (!board) return null;
  return (
    <div className="shrink-0 px-4 pt-2 pb-4">
      <QuickCreateBar project={board.plan.projects.find((p) => p.id === projectId)} />
    </div>
  );
}

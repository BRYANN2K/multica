"use client";

import { useMemo, type FormEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { useMutation } from "@tanstack/react-query";
import { isImeComposing } from "@multica/core/utils";
import { api } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useQuickCreateStore, type QuickCreateActorRef } from "@multica/core/issues/stores/quick-create-store";
import { useModalStore } from "@multica/core/modals";
import type { PanelPlace } from "@multica/core/panel";
import { recordProjectUse } from "@multica/core/projects";
import { useReviewQueueStore } from "@multica/core/review-queue";
import { useActorName } from "@multica/core/workspace/hooks";
import type { Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { ArrowUp, Plus } from "@multica/ui/icons";
import { useT } from "../../../i18n";
import { useMainAgent } from "../../../window/use-main-agent";
import { useWindowBoard } from "./board-context";

/** Who takes a task described here: the agent the window speaks to from this project. */
function useMainActor(project: Project | undefined): QuickCreateActorRef | null {
  const projectId = project?.id ?? null;
  const place = useMemo<PanelPlace>(() => ({ kind: "overview", id: null, projectId }), [projectId]);
  const { main } = useMainAgent(useWorkspaceId(), place);
  return main ? { type: "agent", id: main.id } : null;
}

/** Describe a task in a sentence and hand it over, without opening the form. */
function QuickCreateBar({ project }: { project?: Project }) {
  const { t } = useT("tasks");
  const wsId = useWorkspaceId();
  const userId = useAuthStore((s) => s.user?.id);
  const { getActorName } = useActorName();
  const actor = useMainActor(project);
  // Kept by project until the server has it: leaving the page loses nothing.
  const draftKey = `new-task:${project?.id ?? ""}`;
  const text = useReviewQueueStore((s) => s.drafts[draftKey] ?? "");
  const setText = (value: string) => useReviewQueueStore.getState().setDraft(draftKey, value);
  const prompt = text.trim();
  const name = actor ? getActorName(actor.type, actor.id) : null;
  const create = useMutation({
    mutationFn: ({ to, prompt }: { to: QuickCreateActorRef; prompt: string }) =>
      api.quickCreateIssue({
        ...(to.type === "agent" ? { agent_id: to.id } : { squad_id: to.id }),
        prompt,
        project_id: project?.id,
      }),
    onSuccess: (_, { to, prompt }) => {
      // What was typed meanwhile is another task.
      if (useReviewQueueStore.getState().drafts[draftKey]?.trim() === prompt) setText("");
      recordProjectUse(userId, wsId, project?.id);
      useQuickCreateStore.getState().countActorCreate(to.type, to.id);
      toast.success(t(($) => $.create.sent, { agent: getActorName(to.type, to.id) }));
    },
  });
  const openForm = () =>
    useModalStore.getState().open("create-issue", {
      ...(prompt ? { initial_description: prompt } : {}),
      ...(project ? { project_id: project.id } : {}),
      ...(actor ? { assignee_type: actor.type, assignee_id: actor.id } : {}),
    });
  const send = () => {
    if (!prompt || create.isPending) return;
    if (actor) create.mutate({ to: actor, prompt });
    else openForm();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  // Enter sends, Shift+Enter breaks the line; an input method keeps its Enter.
  const onKeyDown = (event: KeyboardEvent) => {
    if (isImeComposing(event) || event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    send();
  };
  const placeholder = name ? t(($) => $.create.placeholder, { agent: name }) : t(($) => $.create.placeholder_none);
  return (
    <div className="flex w-full max-w-md flex-col gap-1">
      {create.isError && (
        <p role="alert" className="flex items-center gap-2 px-1 text-caption text-destructive">
          <span className="min-w-0 flex-1">{t(($) => $.create.not_sent)}</span>
          <Button type="button" variant="outline" size="xs" onClick={send}>
            {t(($) => $.create.retry)}
          </Button>
        </p>
      )}
      <form
        onSubmit={submit}
        data-slot="quick-create-bar"
        className="flex min-h-11 w-full items-end gap-2 rounded-xl border border-surface-border bg-card p-1.5 shadow-surface focus-within:border-ring"
      >
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t(($) => $.create.full_form)} onClick={openForm}>
          <Plus />
        </Button>
        <textarea
          rows={1}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          aria-label={placeholder}
          placeholder={placeholder}
          className="max-h-40 min-w-0 flex-1 resize-none self-center overflow-y-auto bg-transparent text-body outline-none [field-sizing:content] placeholder:text-muted-foreground"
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
    </div>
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

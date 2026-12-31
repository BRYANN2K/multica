"use client";

import { use } from "react";
import { useModalStore } from "@multica/core/modals";
import { paths, useWorkspaceSlug } from "@multica/core/paths";
import { ListTodo } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@multica/ui/components/ui/tooltip";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { ChatStageContext } from "./chat-stage-context";
import { issueDraftFrom } from "./selection-text";

/** Opens the new task window on a passage of a discussion, linking back to it.
 *  Null where there is no discussion to link to. */
export function useTaskFromChat(): ((text: string) => void) | null {
  const { t } = useT("chat");
  const stage = use(ChatStageContext);
  // A message can be drawn outside a workspace route: no door there, never a throw.
  const slug = useWorkspaceSlug();
  const sessionId = stage?.sessionId;
  if (!sessionId || !slug) return null;
  return (text) =>
    useModalStore.getState().open("create-issue", {
      ...issueDraftFrom(text, `[${t(($) => $.selection.from_chat)}](${paths.workspace(slug).chatSession(sessionId)})`),
      ...(stage.projectId ? { project_id: stage.projectId } : {}),
      source: "chat",
      isolated_draft: true,
    });
}

/** "Make a task" in a message's actions. */
export function MessageTaskButton(props: { content: string; className?: string }) {
  const stage = use(ChatStageContext);
  return stage?.sessionId && props.content.trim() ? <TaskButton {...props} /> : null;
}

function TaskButton({ content, className }: { content: string; className?: string }) {
  const { t } = useT("chat");
  const makeTask = useTaskFromChat();
  if (!makeTask) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={cn("text-faint-foreground hover:text-foreground", className)}
            aria-label={t(($) => $.selection.create_task)}
            onClick={() => makeTask(content)}
          />
        }
      >
        <ListTodo className="size-3" />
      </TooltipTrigger>
      <TooltipContent side="top">{t(($) => $.selection.create_task)}</TooltipContent>
    </Tooltip>
  );
}

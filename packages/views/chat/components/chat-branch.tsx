"use client";

import { toast } from "sonner";
import { useBranchChatSession } from "@multica/core/chat/branch";
import { useChatStore } from "@multica/core/chat";
import { useWorkspacePaths } from "@multica/core/paths";
import type { ChatBranchSource, ChatMessage, ChatSession } from "@multica/core/types";
import { GitBranch } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@multica/ui/components/ui/tooltip";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";
import { useNavigation } from "../../navigation";
import { CHAT_COLUMN, CHAT_GUTTER } from "./chat-column";

/** Shows another chat where this one is shown: in the page, or in the floating window. */
function useOpenChat() {
  const { pathname, push } = useNavigation();
  const chatPath = useWorkspacePaths().chat();
  return (session: Pick<ChatSession, "id" | "agent_id">, from: string) => {
    const store = useChatStore.getState();
    // A project's own chat does not follow the open chat of the workspace.
    if (store.activeSessionId !== from) {
      push(`${chatPath}?session=${session.id}`);
      return;
    }
    store.setSelectedAgentId(session.agent_id);
    store.requestComposerFocus(session.id, pathname === chatPath ? "page" : "window");
    store.setActiveSession(session.id);
  };
}

/** Continues from this answer in a new chat. The server says where that is possible. */
export function BranchButton({ message }: { message: ChatMessage }) {
  return message.can_branch ? <BranchAction message={message} /> : null;
}

function BranchAction({ message }: { message: ChatMessage }) {
  const { t } = useT("chat");
  const branch = useBranchChatSession();
  const open = useOpenChat();
  const label = t(($) => $.branch.action);
  const start = async () => {
    try {
      const session = await branch.mutateAsync({
        sessionId: message.chat_session_id,
        messageId: message.id,
        name: (title) => t(($) => $.branch.title, { title }),
      });
      open(session, message.chat_session_id);
    } catch {
      toast.error(t(($) => $.branch.failed));
    }
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="text-faint-foreground hover:text-foreground"
            aria-label={label}
            disabled={branch.isPending}
            onClick={() => void start()}
          />
        }
      >
        <GitBranch className="size-3" />
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

/** Says, at the top of a branched chat, which answer it continues from. */
export function BranchOrigin({ session }: { session: Pick<ChatSession, "id" | "agent_id" | "branched_from"> }) {
  const { t } = useT("chat");
  const open = useOpenChat();
  const from = session.branched_from;
  if (!from) return null;
  return (
    <section data-slot="chat-branch-origin" className="mb-4 flex w-full flex-col gap-2 rounded-lg border bg-muted/30 px-4 py-3 text-body">
      <div className="flex min-w-0 items-center gap-2">
        <GitBranch className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{t(($) => $.branch.origin)}</span>
        {!from.unavailable && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => open({ id: from.chat_session_id, agent_id: session.agent_id }, session.id)}
          >
            {t(($) => $.branch.open_origin)}
          </Button>
        )}
      </div>
      <BranchExcerpt from={from} />
      <p className="text-caption text-muted-foreground">{t(($) => $.branch.files_note)}</p>
    </section>
  );
}

/** A branched chat before its first message: there is nothing to suggest, it already has a subject. */
export function BranchEmptyState({ session }: { session: Pick<ChatSession, "id" | "agent_id" | "branched_from"> }) {
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col justify-end overflow-y-auto pt-10", CHAT_GUTTER)}>
      <div className={CHAT_COLUMN}>
        <BranchOrigin session={session} />
      </div>
    </div>
  );
}

function BranchExcerpt({ from }: { from: ChatBranchSource }) {
  const { t } = useT("chat");
  const text = from.unavailable ? t(($) => $.branch.unavailable) : from.preview;
  return text ? (
    <p className="line-clamp-3 border-l-2 pl-3 text-muted-foreground wrap-anywhere">{text}</p>
  ) : null;
}

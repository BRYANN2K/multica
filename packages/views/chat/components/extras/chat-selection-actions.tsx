"use client";

import { use } from "react";
import { useModalStore } from "@multica/core/modals";
import { useWorkspacePaths } from "@multica/core/paths";
import { CornerUpLeft, ListTodo } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../../../i18n";
import { ChatStageContext } from "./chat-stage-context";
import { issueDraftFrom, quoteBlock } from "./selection-text";

function ChatSelectionActions({ quote, done }: { quote: string; done: () => void }) {
  const { t } = useT("chat");
  const stage = use(ChatStageContext);
  const paths = useWorkspacePaths();
  if (!stage?.sessionId) return null;
  const finish = () => {
    window.getSelection()?.removeAllRanges();
    done();
  };
  const createTask = () => {
    const link = `[${t(($) => $.selection.from_chat)}](${paths.chatSession(stage.sessionId!)})`;
    finish();
    useModalStore.getState().open("create-issue", {
      ...issueDraftFrom(quote, link),
      ...(stage.projectId ? { project_id: stage.projectId } : {}),
      isolated_draft: true,
    });
  };
  return (
    <>
      <Button variant="ghost" size="sm" onMouseDown={(event) => event.preventDefault()} onClick={createTask}>
        <ListTodo />
        {t(($) => $.selection.create_task)}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          finish();
          stage.insertIntoDraft(quoteBlock(quote));
        }}
      >
        <CornerUpLeft />
        {t(($) => $.selection.quote)}
      </Button>
    </>
  );
}

/** What the selection popup of an answer offers beside annotating. */
export const chatSelectionActions = (quote: string, done: () => void) => (
  <ChatSelectionActions quote={quote} done={done} />
);

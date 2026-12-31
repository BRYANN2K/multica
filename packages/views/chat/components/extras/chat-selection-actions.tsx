"use client";

import { use } from "react";
import { CornerUpLeft, ListTodo } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "../../../i18n";
import { ChatStageContext } from "./chat-stage-context";
import { useTaskFromChat } from "./chat-task-from-message";
import { quoteBlock } from "./selection-text";

function ChatSelectionActions({ quote, done }: { quote: string; done: () => void }) {
  const { t } = useT("chat");
  const stage = use(ChatStageContext);
  const makeTask = useTaskFromChat();
  if (!stage?.sessionId || !makeTask) return null;
  const finish = () => {
    window.getSelection()?.removeAllRanges();
    done();
  };
  const createTask = () => {
    finish();
    makeTask(quote);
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

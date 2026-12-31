import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { useModalStore } from "@multica/core/modals";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import { TooltipProvider } from "@multica/ui/components/ui/tooltip";
import enChat from "../../../locales/en/chat.json";
import { MessageTaskButton } from "./chat-task-from-message";
import { ChatStageContext, type ChatStage } from "./chat-stage-context";

const stage = (sessionId: string | null) => ({ sessionId, projectId: "p1" }) as ChatStage;

function view(sessionId: string | null, content = "## Export the orders\n\nAs CSV.") {
  return render(
    <WorkspaceSlugProvider slug="acme">
      <TooltipProvider>
        <I18nProvider locale="en" resources={{ en: { chat: enChat } }}>
          <ChatStageContext value={stage(sessionId)}>
            <MessageTaskButton content={content} />
          </ChatStageContext>
        </I18nProvider>
      </TooltipProvider>
    </WorkspaceSlugProvider>,
  );
}

describe("a task from a message", () => {
  beforeEach(() => useModalStore.getState().close());

  it("opens the new task window with the message and a way back to the discussion", () => {
    view("s1");
    fireEvent.click(screen.getByRole("button", { name: enChat.selection.create_task }));

    expect(useModalStore.getState().modal).toBe("create-issue");
    expect(useModalStore.getState().data).toMatchObject({
      initial_title: "Export the orders",
      project_id: "p1",
      source: "chat",
    });
    expect(useModalStore.getState().data?.initial_description).toContain("/acme/chat?session=s1");
  });

  it("offers nothing where there is no discussion to lead back to", () => {
    view(null);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

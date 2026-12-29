import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { WorkspaceSlugProvider } from "@multica/core/paths";
import type { ChatMessage } from "@multica/core/types";
import { TooltipProvider } from "@multica/ui/components/ui/tooltip";
import enEditor from "../locales/en/editor.json";
import enLayout from "../locales/en/layout.json";
import { NavigationProvider } from "../navigation";
import { PreviewOriginContext, previewKey } from "../editor/preview-origin";
import { RichContent } from "../rich-content";

const api = vi.hoisted(() => ({ listChatMessages: vi.fn(), getAttachmentBlob: vi.fn() }));
vi.mock("@multica/core/api", async (original) => ({ ...(await original<object>()), api }));

import { usePreviewOrigin } from "./components/use-preview-origin";
import { ChatPreviewPage, findChatPreview } from "./chat-preview-page";

const IMAGE = "00000000-0000-4000-8000-000000000001";
const FIRST = "<p>first</p>";
const SECOND = `<p>second &amp; last</p>\n<img src="/api/attachments/${IMAGE}/download">`;
const content = `Two of them.\n\n\`\`\`html title="One"\n${FIRST}\n\`\`\`\n\n- in a list\n\n  \`\`\`html title="Two"\n  ${SECOND.replace("\n", "\n  ")}\n  \`\`\`\n`;
const message = {
  id: "m1", role: "assistant", content,
  attachments: [{ id: IMAGE, filename: "a.png", content_type: "image/png", size_bytes: 3, url: "", download_url: "", markdown_url: "" }],
} as unknown as ChatMessage;

const openInNewTab = vi.fn();
function show(node: ReactNode) {
  const nav = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), pathname: "/acme/chat", searchParams: new URLSearchParams(), hash: "", getShareableUrl: (p: string) => p, openInNewTab };
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider locale="en" resources={{ en: { editor: enEditor, layout: enLayout } }}>
        <WorkspaceSlugProvider slug="acme">
          <NavigationProvider value={nav as never}>
            <TooltipProvider>{node}</TooltipProvider>
          </NavigationProvider>
        </WorkspaceSlugProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}
function Message() {
  return (
    <PreviewOriginContext value={usePreviewOrigin("s1", message)}>
      <RichContent content={content} attachments={message.attachments} phase="settled" />
    </PreviewOriginContext>
  );
}
const page = (key: string, title?: string) => (
  <ChatPreviewPage sessionId="s1" messageId="m1" previewKey={key} title={title} />
);

beforeEach(() => {
  vi.clearAllMocks();
  api.listChatMessages.mockResolvedValue([message]);
  api.getAttachmentBlob.mockResolvedValue(new Blob(["png"]));
});
afterEach(cleanup);

describe("a chat preview in its own tab", () => {
  it("AC-C6-1: the button of the second preview opens that preview, with its title", async () => {
    show(
      <Message />,
    );
    const buttons = await screen.findAllByRole("button", { name: "Open in a tab" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]!);
    const [path, title, options] = openInNewTab.mock.calls[0]!;
    expect(title).toBe("Two");
    expect(options).toEqual({ activate: true });
    const url = new URL(path, "https://app.example.com");
    expect(url.pathname).toBe(`/acme/chat-preview/s1/m1/${previewKey(SECOND)}`);
    expect(findChatPreview(content, url.pathname.split("/").pop()!)).toBe(SECOND);
  });

  it("offers no tab where the message is unknown", async () => {
    show(<RichContent content={content} phase="settled" />);
    await screen.findAllByRole("button", { name: "Source" });
    expect(screen.queryByRole("button", { name: "Open in a tab" })).toBeNull();
  });

  it("AC-C6-2 and AC-C6-4: from its address alone, shows the preview in the same closed frame, images included", async () => {
    show(page(previewKey(SECOND), "Two"));
    expect(screen.getByRole("heading", { name: "Two" })).toBeInTheDocument();
    const frame = await screen.findByTitle("Two");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    const doc = frame.getAttribute("srcdoc")!;
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("second &amp; last");
    expect(doc).toContain('<img src="data:image/png;base64,');
    expect(doc).not.toContain("first");
  });

  it("AC-C6-3: says when the message or the preview is gone, and leads back to the chat", async () => {
    show(page("nothing"));
    expect(await screen.findByText(enEditor.html_block.gone_title)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: enEditor.html_block.back_to_chat })).toHaveAttribute("href", "/acme/chat?session=s1");
    cleanup();
    api.listChatMessages.mockResolvedValue([]);
    show(page(previewKey(FIRST)));
    expect(await screen.findByText(enEditor.html_block.gone_title)).toBeInTheDocument();
  });

  it("does not call a chat that failed to load a missing preview", async () => {
    api.listChatMessages.mockRejectedValue(new Error("offline"));
    show(page(previewKey(FIRST)));
    await waitFor(() => expect(screen.getByText(enEditor.html_block.load_error)).toBeInTheDocument());
  });
});

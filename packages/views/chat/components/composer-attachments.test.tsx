import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { QueryClientProvider } from "@tanstack/react-query";
import { ApiClient, setApiInstance } from "@multica/core/api";
import { createAuthStore, registerAuthStore } from "@multica/core/auth";
import { createChatStore, registerChatStore, useChatStore } from "@multica/core/chat";
import { abortAll, __trackedUploadCountForTest } from "@multica/core/drafts/upload-coordinator";
import { I18nProvider } from "@multica/core/i18n/react";
import { createQueryClient } from "@multica/core/query-client";
import type { Attachment, StorageAdapter } from "@multica/core/types";
import enCommon from "../../locales/en/common.json";
import enChat from "../../locales/en/chat.json";
import enEditor from "../../locales/en/editor.json";
import enIssues from "../../locales/en/issues.json";
import { NavigationProvider } from "../../navigation";
import { ChatInput } from "./chat-input";

const resources = { en: { common: enCommon, chat: enChat, editor: enEditor, issues: enIssues } };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const uploaded = (n: number, filename: string): Attachment => ({
  id: uuid(n),
  workspace_id: "ws",
  issue_id: null,
  comment_id: null,
  chat_session_id: null,
  chat_message_id: null,
  uploader_type: "member",
  uploader_id: "user",
  url: `/files/${filename}`,
  download_url: `/files/${filename}`,
  markdown_url: `/api/attachments/${uuid(n)}/download`,
  filename,
  content_type: filename.endsWith(".png") ? "image/png" : "text/plain",
  size_bytes: 9,
  created_at: "2026-01-01T00:00:00Z",
});

type Pending = { file: File; finish: (value: Attachment) => void; fail: (error: Error) => void };
let uploads: Pending[];
let onSend: ReturnType<typeof vi.fn>;

beforeEach(() => {
  uploads = [];
  onSend = vi.fn(() => true);
  URL.createObjectURL = vi.fn(() => `blob:local-${uploads.length}`);
  URL.revokeObjectURL = vi.fn();
  const values = new Map<string, string>();
  const storage: StorageAdapter = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
  const client = new ApiClient("");
  setApiInstance(client);
  registerAuthStore(createAuthStore({ api: client, storage, cookieAuth: true }));
  registerChatStore(createChatStore({ storage }));
  useChatStore.setState({ activeSessionId: "session", selectedAgentId: "agent" });
  vi.spyOn(client, "uploadFile").mockImplementation(
    (file) => new Promise((finish, fail) => { uploads.push({ file: file as File, finish, fail }); }),
  );
});

afterEach(() => {
  cleanup();
  abortAll();
  vi.restoreAllMocks();
});

async function mount() {
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider locale="en" resources={resources}>
        <NavigationProvider value={{ push: vi.fn(), pathname: "/ws/chat" } as never}>
          <ChatInput uploadEnabled agentName="Synthetic agent" onSend={onSend as never} />
        </NavigationProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(view.container.querySelector(".tiptap")).not.toBeNull());
  const dom = view.container.querySelector<HTMLElement & { editor: Editor }>(".tiptap")!;
  return {
    ...view,
    dom,
    editor: dom.editor,
    type: (text: string) => {
      act(() => { dom.focus(); });
      act(() => { dom.editor.commands.insertContent(text); });
    },
    pick: async (...names: string[]) => {
      for (const name of names) {
        const count = uploads.length;
        const type = name.endsWith(".png") ? "image/png" : "text/plain";
        fireEvent.change(view.container.querySelector('input[type="file"]')!, {
          target: { files: [new File([name], name, { type })] },
        });
        await waitFor(() => expect(uploads).toHaveLength(count + 1));
      }
    },
    finish: async () => {
      await act(async () => {
        uploads.forEach(({ file, finish }, index) => finish(uploaded(index + 1, file.name)));
      });
      await waitFor(() => expect(__trackedUploadCountForTest()).toBe(0));
      await waitFor(() => expect(view.container.querySelector("[data-upload]")).toBeNull());
    },
    marks: () => [...dom.querySelectorAll("[data-image-mark]")].map((mark) => mark.textContent),
    thumbnails: () =>
      screen.queryAllByRole("button", { name: /^View Image #/ }).map((button) => button.textContent),
    // The button wakes up with the draft, a moment after the document changed.
    send: async () => {
      const button = view.container.querySelector('[data-slot="chat-send-button"] button')!;
      await waitFor(() => expect(button).toBeEnabled());
      fireEvent.click(button);
    },
  };
}

describe("attachments in the message box", () => {
  it("AC-C3-1: a picked image is a thumbnail and a mark at the caret, never a picture in the text", async () => {
    const box = await mount();
    box.type("before after");
    act(() => { box.editor.commands.setTextSelection(8); });
    await box.pick("wide.png");
    await waitFor(() => expect(box.marks()).toEqual(["Image #1"]));
    expect(box.thumbnails()).toEqual(["#1"]);
    expect(box.dom.querySelector("p")!.textContent).toBe("before Image #1after");
    expect(box.dom.querySelector("img:not(.ProseMirror-separator)")).toBeNull();
  });

  it("AC-C3-1: a pasted image does the same", async () => {
    const box = await mount();
    box.type("look ");
    const file = new File(["x"], "shot.png", { type: "image/png" });
    fireEvent.paste(box.dom, {
      clipboardData: { files: [file], items: [], types: ["Files"], getData: () => "" },
    });
    await waitFor(() => expect(box.marks()).toEqual(["Image #1"]));
    expect(box.thumbnails()).toEqual(["#1"]);
  });

  it("AC-C3-3: a thumbnail opens the viewer, and Escape gives the caret back", async () => {
    const box = await mount();
    await box.pick("a.png");
    await box.finish();
    fireEvent.click(screen.getByRole("button", { name: "View Image #1" }));
    const viewer = await screen.findByRole("dialog");
    expect(viewer).toHaveTextContent("a.png");
    fireEvent.keyDown(document.activeElement ?? viewer, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(box.dom).toHaveFocus());
  });

  it("AC-C3-4: removing a thumbnail removes its mark and renumbers the others in both places", async () => {
    const box = await mount();
    await box.pick("a.png", "b.png", "c.png");
    await box.finish();
    expect(box.marks()).toEqual(["Image #1", "Image #2", "Image #3"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Image #2" }));
    await waitFor(() => expect(box.marks()).toEqual(["Image #1", "Image #2"]));
    expect(box.thumbnails()).toEqual(["#1", "#2"]);
    const alts = [...box.container.querySelectorAll('[data-slot="composer-attachments"] img')].map((i) => i.getAttribute("alt"));
    expect(alts).toEqual(["a.png", "c.png"]);
  });

  it("AC-C3-5: deleting a mark removes its thumbnail, and undo brings both back", async () => {
    const box = await mount();
    box.type("see ");
    await box.pick("a.png");
    await box.finish();
    act(() => { box.editor.view.dispatch(closeHistory(box.editor.state.tr)); });
    act(() => { box.editor.commands.focus("end"); });
    fireEvent.keyDown(box.dom, { key: "Backspace", code: "Backspace" });
    if (box.marks().length) act(() => { box.editor.commands.deleteRange({ from: 5, to: 6 }); });
    await waitFor(() => expect(box.thumbnails()).toEqual([]));
    act(() => { box.editor.commands.undo(); });
    await waitFor(() => expect(box.marks()).toEqual(["Image #1"]));
    expect(box.thumbnails()).toEqual(["#1"]);
    await waitFor(() => expect(useChatStore.getState().inputDraftAttachments.session).toHaveLength(1));
  });

  it("AC-C3-6: an upload shows on the thumbnail and holds the send", async () => {
    const box = await mount();
    box.type("hello ");
    await box.pick("a.png");
    expect(screen.getByRole("status", { name: enEditor.upload.in_progress })).toBeInTheDocument();
    fireEvent.keyDown(box.dom, { key: "Enter", code: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    await box.finish();
    expect(screen.queryByRole("status", { name: enEditor.upload.in_progress })).toBeNull();
  });

  it("AC-C3-7: a failed upload stays with retry and remove, keeps the text, and a retry clears it", async () => {
    const box = await mount();
    box.type("keep me ");
    await box.pick("a.png");
    await act(async () => { uploads[0]!.fail(new Error("offline")); });
    const retry = await screen.findByRole("button", { name: "Upload Image #1 again" });
    expect(screen.getByRole("button", { name: "Remove Image #1" })).toBeInTheDocument();
    expect(box.dom).toHaveTextContent("keep me");
    await box.send();
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.click(retry);
    await waitFor(() => expect(uploads).toHaveLength(2));
    await act(async () => { uploads[1]!.finish(uploaded(9, "a.png")); });
    await waitFor(() => expect(box.container.querySelector("[data-upload]")).toBeNull());
    await box.send();
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend.mock.calls[0]![1]).toEqual([uuid(9)]);
  });

  it("AC-C3-8: an image alone can be sent", async () => {
    const box = await mount();
    await box.pick("a.png");
    await box.finish();
    await box.send();
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    expect(onSend.mock.calls[0]![1]).toEqual([uuid(1)]);
  });

  it("AC-C3-9: another chat and back restores text, thumbnails and marks", async () => {
    const box = await mount();
    box.type("first ");
    await box.pick("a.png", "notes.txt");
    await box.finish();
    await waitFor(() => expect(useChatStore.getState().inputDrafts.session).toContain(uuid(2)));
    act(() => { useChatStore.setState({ activeSessionId: "other" }); });
    await waitFor(() => expect(box.thumbnails()).toEqual([]));
    act(() => { useChatStore.setState({ activeSessionId: "session" }); });
    await waitFor(() => expect(box.thumbnails()).toEqual(["#1"]));
    expect(box.marks()).toEqual(["Image #1"]);
    expect(box.dom).toHaveTextContent("first");
    expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeInTheDocument();
  });

  it("AC-C3-10: the agent receives the same references and ids, in reading order", async () => {
    const box = await mount();
    box.type("one ");
    await box.pick("a.png");
    box.type(" two ");
    await box.pick("b.png");
    await box.finish();
    await box.send();
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const [content, ids] = onSend.mock.calls[0]!;
    expect(content).toBe(
      `one ![a.png](/api/attachments/${uuid(1)}/download) two ![b.png](/api/attachments/${uuid(2)}/download)`,
    );
    expect(ids).toEqual([uuid(1), uuid(2)]);
  });
});

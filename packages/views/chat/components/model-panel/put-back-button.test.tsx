import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { I18nProvider } from "@multica/core/i18n/react";
import type { Attachment } from "@multica/core/types";
import type { RowAttachment } from "../../../editor/extensions/image-mark";
import enModel from "../../../locales/en/model.json";

const getText = vi.hoisted(() => vi.fn());
const remove = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("@multica/core/api", () => ({ api: { getAttachmentTextContent: getText } }));
vi.mock("sonner", () => ({ toast: { error: toastError } }));
vi.mock("../../../editor/extensions/image-mark", () => ({ removeRowAttachment: remove }));
vi.mock("../../../editor/extensions/file-upload", () => ({ PASTED_TEXT_FILENAME: "pasted-text.txt" }));

import { PutBackButton } from "./put-back-button";

const url = "/api/attachments/a1/download";
const file = { id: "a1", url: "u", download_url: "d", markdown_url: url } as Attachment;
const item = { pos: 0, url, filename: "pasted-text.txt" } as RowAttachment;
const insert = vi.fn();
const chain = { focus: () => chain, insertContentAt: (...args: unknown[]) => (insert(...args), chain), run: () => true };
const editor = {
  chain: () => chain,
  state: {
    doc: {
      content: { size: 20 },
      descendants: (visit: (node: unknown, pos: number) => void) =>
        visit({ type: { name: "fileCard" }, attrs: { href: url } }, 4),
    },
  },
} as unknown as Editor;

const mount = (over: Partial<RowAttachment> = {}) =>
  render(
    <I18nProvider locale="en" resources={{ en: { model: enModel } }}>
      <PutBackButton editor={editor} item={{ ...item, ...over }} attachments={[file]} />
    </I18nProvider>,
  );

describe("PutBackButton", () => {
  beforeEach(() => vi.clearAllMocks());

  it("writes the pasted text back where its file stood", async () => {
    getText.mockResolvedValue({ text: "a long paste" });
    mount();
    fireEvent.click(screen.getByRole("button", { name: enModel.put_back }));
    await waitFor(() => expect(insert).toHaveBeenCalledWith(4, "a long paste", { contentType: "markdown" }));
    expect(remove).toHaveBeenCalledWith(editor, 4);
  });

  it("keeps the file when its text cannot be read", async () => {
    getText.mockRejectedValue(new Error("gone"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: enModel.put_back }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(enModel.put_back_failed));
    expect(remove).not.toHaveBeenCalled();
  });

  it("is only offered for pasted text", () => {
    mount({ filename: "report.txt" });
    expect(screen.queryByRole("button")).toBeNull();
  });
});

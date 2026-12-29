"use client";

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fromMarkdown } from "mdast-util-from-markdown";
import type { Root, RootContent } from "mdast";
import { chatMessagesOptions } from "@multica/core/chat/queries";
import { useWorkspacePaths } from "@multica/core/paths";
import type { Attachment } from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { buttonVariants } from "@multica/ui/components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@multica/ui/components/ui/empty";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { MessageSquare, RotateCw } from "@multica/ui/icons";
import { AttachmentDownloadProvider } from "../editor/attachment-download-context";
import { CodeBlockIframe } from "../editor/code-block-iframe";
import { useHtmlBlockDocument } from "../editor/hooks/use-html-block-document";
import { previewKey } from "../editor/preview-origin";
import { useT } from "../i18n";
import { PageHeader } from "../layout/page-header";
import { AppLink } from "../navigation";

/** The source of one ```html block of a message, or null when it is not there. */
export function findChatPreview(content: string, key: string): string | null {
  const visit = (node: Root | RootContent): string | null => {
    if (node.type === "code") {
      return node.lang === "html" && previewKey(node.value) === key ? node.value : null;
    }
    for (const child of "children" in node ? node.children : []) {
      const found = visit(child);
      if (found !== null) return found;
    }
    return null;
  };
  return visit(fromMarkdown(content));
}

/**
 * One preview of a chat message with the whole tab to itself. The address
 * holds the message and the preview, not the page, so a restored tab reads
 * the same message again.
 */
export function ChatPreviewPage({
  sessionId,
  messageId,
  previewKey: key,
  title,
}: {
  sessionId: string;
  messageId: string;
  previewKey: string;
  title?: string;
}) {
  const { t } = useT("editor");
  const { t: tLayout } = useT("layout");
  const paths = useWorkspacePaths();
  const query = useQuery({ ...chatMessagesOptions(sessionId), refetchOnMount: "always" });
  const message = query.data?.find((m) => m.id === messageId);
  const html = useMemo(() => (message ? findChatPreview(message.content, key) : null), [message, key]);
  const [reloads, setReloads] = useState(0);
  const pending = html === null && query.isFetching;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <PageHeader>
        <h1 className="min-w-0 flex-1 truncate text-body font-medium">
          {title ?? tLayout(($) => $.tab.preview)}
        </h1>
        {html !== null && (
          <IconButton
            label={t(($) => $.attachment.reload)}
            className="text-muted-foreground"
            onClick={() => setReloads((n) => n + 1)}
          >
            <RotateCw className="size-4" />
          </IconButton>
        )}
        <AppLink href={paths.chatSession(sessionId)} className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <MessageSquare aria-hidden className="size-4" />
          {t(($) => $.html_block.back_to_chat)}
        </AppLink>
      </PageHeader>
      {html !== null ? (
        <AttachmentDownloadProvider attachments={message?.attachments ?? NO_ATTACHMENTS}>
          <PreviewFrame key={reloads} html={html} title={title ?? t(($) => $.code_block.html_preview)} />
        </AttachmentDownloadProvider>
      ) : pending ? (
        <div className="flex-1 p-4">
          <Skeleton className="h-full w-full" />
        </div>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {query.isError ? t(($) => $.html_block.load_error) : t(($) => $.html_block.gone_title)}
            </EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}

const NO_ATTACHMENTS: Attachment[] = [];

function PreviewFrame({ html, title }: { html: string; title: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const srcDoc = useHtmlBlockDocument(hostRef, html);
  return (
    <div ref={hostRef} className="min-h-0 flex-1 bg-surface">
      {srcDoc === null ? (
        <Skeleton className="h-full w-full rounded-none" />
      ) : (
        <CodeBlockIframe
          html={srcDoc}
          title={title}
          heightClassName="h-full"
          className="block rounded-none border-0 bg-transparent"
        />
      )}
    </div>
  );
}

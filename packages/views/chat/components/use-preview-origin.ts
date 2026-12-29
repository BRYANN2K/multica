import { useMemo } from "react";
import { paths, useWorkspaceSlug } from "@multica/core/paths";
import type { ChatMessage } from "@multica/core/types";
import type { PreviewOrigin } from "../../editor/preview-origin";
import { useOptionalNavigation } from "../../navigation";

/** Lets a stored message's previews open in their own tab, where there are tabs. */
export function usePreviewOrigin(
  sessionId: string | null | undefined,
  message: ChatMessage | undefined,
): PreviewOrigin | null {
  const openInNewTab = useOptionalNavigation()?.openInNewTab;
  const slug = useWorkspaceSlug();
  const messageId = message?.id;
  const content = message?.content;
  return useMemo(
    () =>
      slug && sessionId && messageId && content && openInNewTab
        ? {
            content,
            open: (key, title) =>
              openInNewTab(paths.workspace(slug).chatPreview(sessionId, messageId, key, title), title, { activate: true }),
          }
        : null,
    [sessionId, messageId, content, openInNewTab, slug],
  );
}

"use client";

// What can be done with one discussion, the same in the chat list and in the
// window's side list.

import { toast } from "sonner";
import { Archive, Link2, MessageCircle, Monitor, Pencil, Square } from "@multica/ui/icons";
import { copyText } from "@multica/ui/lib/clipboard";
import { useSetChatSessionPinned } from "@multica/core/chat/mutations";
import { useWorkspacePaths } from "@multica/core/paths";
import type { ChatSession } from "@multica/core/types";
import type { RowActionItem } from "../../../common/row-actions-menu";
import { useT } from "../../../i18n";
import { useNavigation } from "../../../navigation";

export function useThreadActions({
  sessions,
  running,
  onArchive,
  onRename,
  onStop,
}: {
  sessions: readonly ChatSession[];
  /** Discussions with a reply being written. */
  running: (sessionId: string) => boolean;
  onArchive: (session: ChatSession) => void;
  onRename: (session: ChatSession) => void;
  onStop: (session: ChatSession) => void;
}): (session: ChatSession, isMain: boolean) => RowActionItem[][] {
  const { t } = useT("chat");
  const { t: tCommon } = useT("common");
  const { t: tLayout } = useT("layout");
  const paths = useWorkspacePaths();
  const { getShareableUrl, openInDesktop } = useNavigation();
  const setPinned = useSetChatSessionPinned();

  /** One main chat per bot: the new one takes the pin, the others give it back. */
  const makeMain = (session: ChatSession) => {
    setPinned.mutate({ sessionId: session.id, pinned: true });
    for (const other of sessions) {
      if (other.agent_id === session.agent_id && other.id !== session.id && other.pinned) {
        setPinned.mutate({ sessionId: other.id, pinned: false });
      }
    }
  };

  return (session, isMain) => {
    // Read when an action runs, not for every row drawn.
    const href = () => paths.chatSession(session.id);
    return [
      [
        {
          key: "main",
          icon: <MessageCircle className="size-3.5" />,
          label: isMain ? t(($) => $.bots.unset_main) : t(($) => $.bots.set_main),
          onSelect: () =>
            isMain ? setPinned.mutate({ sessionId: session.id, pinned: false }) : makeMain(session),
        },
        ...(isMain
          ? []
          : [
              {
                key: "rename",
                icon: <Pencil className="size-3.5" />,
                label: t(($) => $.header.rename),
                onSelect: () => onRename(session),
              },
            ]),
        {
          key: "copy-link",
          icon: <Link2 className="size-3.5" />,
          label: tLayout(($) => $.rail.copy_link),
          onSelect: () => {
            void copyText(getShareableUrl(href())).then((ok) => {
              if (ok) toast.success(tLayout(($) => $.rail.link_copied));
            });
          },
        },
        ...(openInDesktop
          ? [
              {
                key: "open-in-desktop",
                icon: <Monitor className="size-3.5" />,
                label: tCommon(($) => $.navigation.open_in_desktop),
                onSelect: () => openInDesktop(href()),
              },
            ]
          : []),
      ],
      [
        running(session.id) && !isMain
          ? {
              key: "stop",
              icon: <Square className="size-3 fill-current" />,
              label: t(($) => $.session_history.row_stop_aria),
              danger: true,
              onSelect: () => onStop(session),
            }
          : {
              key: "archive",
              icon: <Archive className="size-3.5" />,
              label: t(($) => $.list.archive),
              disabled: running(session.id),
              onSelect: () => onArchive(session),
            },
      ],
    ];
  };
}

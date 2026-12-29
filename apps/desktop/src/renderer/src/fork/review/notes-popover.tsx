// Every note of a review in one place, and the two ways out: the clipboard or
// a comment on the issue, where the agent working on it reads them.

import { useState } from "react";
import { toast } from "sonner";
import { Copy, MessageSquare, Trash2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { useT } from "@multica/views/i18n";
import { SendToIssue } from "../shared/send-to-issue";
import { noteLines, notesToMarkdown, splitPath, type ReviewNote } from "./review-model";
import { notesOf, useReviewStore } from "./review-store";

export function NotesPopover({
  root,
  title,
  worktreeTask,
  onJump,
  sendable = true,
}: {
  root: string;
  title: string;
  worktreeTask: string | undefined;
  onJump: (note: ReviewNote) => void;
  /** False where the page has its own way to send. */
  sendable?: boolean;
}) {
  const { t } = useT("workbench");
  const notes = useReviewStore(notesOf(root));
  const { removeNote, clearNotes } = useReviewStore.getState();
  const [open, setOpen] = useState(false);
  const markdown = () => notesToMarkdown(notes, title, t);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant={notes.length > 0 ? "brandSubtle" : "outline"} size="xs" />}>
        <MessageSquare />
        {notes.length === 0 ? t(($) => $.notes.button) : t(($) => $.notes.count, { count: notes.length })}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-104 gap-0 p-0">
        {notes.length === 0 ? (
          <p className="p-4 text-label text-muted-foreground">
            {t(($) => $.notes.how)}
          </p>
        ) : (
          <>
            <ul className="max-h-80 overflow-y-auto p-1">
              {notes.map((note) => (
                <li key={note.id} className="group/note flex items-start rounded-md hover:bg-muted/60">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onJump(note);
                    }}
                    className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span className="block truncate font-mono text-micro text-muted-foreground" title={note.path}>
                      {splitPath(note.path).name}:{noteLines(note, t)}
                    </span>
                    <span className="line-clamp-2 text-label">{note.body}</span>
                  </button>
                  <IconButton
                    size="icon-xs"
                    label={t(($) => $.notes.delete)}
                    className="mt-1 mr-1 opacity-0 group-focus-within/note:opacity-100 group-hover/note:opacity-100"
                    onClick={() => removeNote(root, note.id)}
                  >
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ul>
            <div className="flex flex-col gap-2 border-t p-2">
              {sendable ? (
                <SendToIssue
                  worktreeTask={worktreeTask}
                  content={markdown}
                  onSent={() => {
                    clearNotes(root);
                    setOpen(false);
                  }}
                />
              ) : null}
              <div className="flex justify-between">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    void copyText(markdown()).then((ok) =>
                      ok ? toast.success(t(($) => $.common.markdown_copied)) : toast.error(t(($) => $.common.copy_failed)),
                    )
                  }
                >
                  <Copy />
                  {t(($) => $.common.copy_markdown)}
                </Button>
                <Button variant="ghost" size="xs" onClick={() => clearNotes(root)}>
                  <Trash2 />
                  {t(($) => $.common.delete_all)}
                </Button>
              </div>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

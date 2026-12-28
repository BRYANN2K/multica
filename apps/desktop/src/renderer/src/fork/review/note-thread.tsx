import { useState } from "react";
import { Pencil, Trash2 } from "@multica/ui/icons";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { noteLines, type NoteSpans, type ReviewNote } from "./review-model";

/** Lines a note is about, as a heading. */
function lineTitle(spans: NoteSpans): string {
  const lines = noteLines(spans);
  return `${lines.includes("-") ? "Lines" : "Line"} ${lines}`;
}

export function NoteComposer({
  spans,
  initial = "",
  onSave,
  onCancel,
}: {
  spans: NoteSpans;
  initial?: string;
  onSave: (body: string) => void;
  onCancel: () => void;
}) {
  const [body, setBody] = useState(initial);
  const save = () => {
    if (body.trim()) onSave(body.trim());
  };
  return (
    <div className="overflow-hidden rounded-lg border bg-surface-raised font-sans">
      <Textarea
        autoFocus
        value={body}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            save();
          }
          if (event.key === "Escape") {
            event.stopPropagation();
            onCancel();
          }
        }}
        aria-label={`Note on ${lineTitle(spans).toLowerCase()}`}
        placeholder="What should change here?"
        className="rounded-none border-0 text-label focus-visible:ring-0 md:text-label"
      />
      <div className="flex items-center gap-2 border-t px-2 py-1.5">
        <span className="mr-auto text-micro text-muted-foreground">{lineTitle(spans)}</span>
        <Button variant="ghost" size="xs" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="xs" disabled={!body.trim()} onClick={save}>
          Save note
        </Button>
      </div>
    </div>
  );
}

export function NoteCard({
  note,
  spans,
  onEdit,
  onRemove,
}: {
  note: ReviewNote;
  /** Null when the lines it was written on are gone. */
  spans: NoteSpans | null;
  onEdit: (body: string) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <NoteComposer
        spans={spans ?? note}
        initial={note.body}
        onSave={(body) => {
          onEdit(body);
          setEditing(false);
        }}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <div data-review-note={note.id} className="rounded-lg border bg-surface-raised font-sans">
      <div className="flex items-center gap-1 border-b py-1 pr-1 pl-3">
        <span className="mr-auto text-micro text-muted-foreground">
          {spans ? lineTitle(spans) : `${lineTitle(note)}, code has changed since`}
        </span>
        <IconButton size="icon-xs" label="Edit note" onClick={() => setEditing(true)}>
          <Pencil />
        </IconButton>
        <IconButton size="icon-xs" label="Delete note" onClick={onRemove}>
          <Trash2 />
        </IconButton>
      </div>
      {spans ? null : (
        <pre className="border-b bg-muted/40 px-3 py-1.5 font-mono text-micro whitespace-pre-wrap text-muted-foreground">
          {note.quote}
        </pre>
      )}
      <p className="px-3 py-2 text-label whitespace-pre-wrap">{note.body}</p>
    </div>
  );
}

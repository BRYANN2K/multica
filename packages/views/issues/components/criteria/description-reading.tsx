"use client";

import { useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import type { Attachment } from "@multica/core/types";
import { ReadonlyContent } from "../../../editor";
import { useReadDescription } from "../../../dossier/mark-words";
import { useT } from "../../../i18n";
import { withoutCriteriaBlock } from "./criteria-block";

/**
 * Whether the description is being read or edited, and what is read: the
 * Criteria section shows the criteria block, so the reading view leaves it out.
 */
export function useDescriptionReading({ id, description, on }: { id: string; description: string; on: boolean }) {
  const table = usePlanStore((s) => s.settings.verdictTable);
  const [editingId, setEditingId] = useState<string | null>(null);
  // What the editor held when it was left, until the description catches up.
  const [left, setLeft] = useState<{ id: string; text: string; was: string } | null>(null);
  const opening = useRef(false);
  const source = left?.id === id && left.was === description ? left.text : description;
  const without = useMemo(() => (on ? withoutCriteriaBlock(source, table) : null), [on, source, table]);
  return {
    /** The text without the block, or null to show the description whole. */
    without,
    editing: editingId === id,
    /** Shows the whole text, then runs `then` with the editor on screen. */
    edit: (then?: () => void) => {
      opening.current = true;
      flushSync(() => setEditingId(id));
      then?.();
      opening.current = false;
    },
    leave: (typed: string | undefined) => {
      if (opening.current || editingId !== id) return;
      setEditingId(null);
      setLeft(typed === undefined ? null : { id, text: typed, was: description });
    },
  };
}

/** The description for a reader: the marks of a dossier's lines are said in words. */
export function ReadonlyDescription({ content, ...rest }: React.ComponentProps<typeof ReadonlyContent>) {
  return <ReadonlyContent {...rest} content={useReadDescription(content)} />;
}

export function DescriptionReading({ text, attachments, attachmentsLoading, onEdit }: {
  text: string;
  attachments: Attachment[] | undefined;
  attachmentsLoading: boolean;
  /** Absent for a reader who cannot write. */
  onEdit?: () => void;
}) {
  const { t } = useT("issues");
  return (
    <div
      data-slot="description-reading"
      onClick={(event) => {
        // A link, a picture or a selection is being used, not the text.
        const used = (event.target as Element).closest("a, button, input, img, [role=button]");
        if (!used && !window.getSelection()?.toString()) onEdit?.();
      }}
    >
      {text && <ReadonlyDescription content={text} attachments={attachments} attachmentsLoading={attachmentsLoading} />}
      {onEdit && (
        <Button
          variant="ghost"
          size="sm"
          className={cn("-ml-2 text-muted-foreground", text && "sr-only focus-visible:not-sr-only")}
          onClick={onEdit}
        >
          {t(($) => $.detail.edit_description_text)}
        </Button>
      )}
    </div>
  );
}

// The body of one file in a review: its diff and the notes written on it.

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { createSafeId } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { cn } from "@multica/ui/lib/utils";
import {
  DiffThreadRow,
  GitHubSplitDiff,
  diffLineSlots,
  diffRangeAnchor,
  findDiffRange,
  languageForPath,
  resolveDiffRange,
  useExpandedCollapseIds,
  useRenderedDiffItems,
  type DiffLineDecoration,
  type DiffLineRange,
  type DiffLineSide,
  type SplitDiffRow,
} from "@multica/views/common/split-diff";
import { useT } from "@multica/views/i18n";
import type { ForkChangedFile, ForkChangesResult, ForkFileDiffResult, ForkReviewScope } from "@shared/fork-workbench";
import { fileDiffOptions } from "../shared/queries";
import { Segments } from "../shared/segments";
import { NoteCard, NoteComposer } from "./note-thread";
import {
  describeScope,
  foldRows,
  placeNote,
  rowsFromAddedFile,
  rowsFromPatch,
  type NoteSpans,
  type ReviewNote,
} from "./review-model";
import { useReviewStore, type DiffLayoutMode } from "./review-store";

/** Past this many rows a file scrolls inside its own frame. */
const VIRTUAL_ROWS = 1500;

export interface FileDiffProps {
  review: string;
  root: string;
  scope: ForkReviewScope;
  ends: Pick<ForkChangesResult, "baseSha" | "headSha">;
  file: ForkChangedFile;
  mode: DiffLayoutMode;
  ignoreWhitespace: boolean;
  /** Draw the whole file instead of the changed parts. */
  wholeFile: boolean;
  notes: ReviewNote[];
  /** True while a note is being written, so the file is not put away. */
  onBusy: (busy: boolean) => void;
}

function Notice({ children }: { children: string }) {
  return <p className="px-4 py-6 text-center text-caption text-muted-foreground">{children}</p>;
}

export function FileDiff(props: FileDiffProps) {
  const { t } = useT("workbench");
  const { root, scope, ends, file, ignoreWhitespace } = props;
  const { data, error, refetch } = useQuery(fileDiffOptions(root, scope, ends, file, ignoreWhitespace));

  if (error || data?.kind === "error") {
    return (
      <div className="flex flex-col items-center pb-4">
        <Notice>{data?.kind === "error" ? data.error : t(($) => $.review.diff_error)}</Notice>
        <Button variant="outline" size="xs" onClick={() => void refetch()}>
          {t(($) => $.common.try_again)}
        </Button>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex justify-center py-6">
        <Spinner className="size-4 text-muted-foreground" />
      </div>
    );
  }
  if (data.kind === "image") return <ImageDiff {...props} data={data} />;
  if (data.kind === "binary") return <Notice>{t(($) => $.review.binary)}</Notice>;
  if (data.kind === "too-large") {
    return <Notice>{t(($) => $.review.too_large, { size: (data.bytes / 1_048_576).toFixed(1) })}</Notice>;
  }
  return <TextDiff {...props} data={data} />;
}

function ImageDiff(props: FileDiffProps & { data: Extract<ForkFileDiffResult, { kind: "image" }> }) {
  const { t } = useT("workbench");
  const { data, notes } = props;
  const [asCode, setAsCode] = useState(notes.length > 0);
  const sides = [
    { label: t(($) => $.review.before), src: data.before, edge: "ring-destructive/40" },
    { label: t(($) => $.review.after), src: data.after, edge: "ring-success/40" },
  ].filter((side) => side.src !== null);
  return (
    <>
      {data.patch ? (
        <div className="flex justify-center border-b py-1.5">
          <Segments
            label={t(($) => $.review.image_as)}
            value={asCode ? "code" : "image"}
            options={[
              ["image", t(($) => $.review.image)],
              ["code", t(($) => $.review.code)],
            ]}
            onChange={(next) => setAsCode(next === "code")}
          />
        </div>
      ) : null}
      {data.patch && asCode ? (
        <TextDiff {...props} data={{ kind: "patch", patch: data.patch }} />
      ) : (
        <div className="flex flex-wrap justify-center gap-6 bg-muted/30 p-4">
          {sides.map((side) => (
            <figure key={side.label} className="flex min-w-0 flex-col items-center gap-2">
              <img
                src={side.src!}
                alt={side.label}
                className={cn("max-h-96 min-h-8 max-w-full rounded-md bg-[repeating-conic-gradient(var(--muted)_0_25%,var(--border)_0_50%)] bg-size-[16px_16px] object-contain ring-1", side.edge)}
              />
              <figcaption className="text-micro text-muted-foreground">{side.label}</figcaption>
            </figure>
          ))}
        </div>
      )}
    </>
  );
}

function emptyReason(file: ForkChangedFile, ignoreWhitespace: boolean) {
  if (file.submodule) return "submodule";
  if (file.status === "R") return "renamed";
  if (ignoreWhitespace) return "whitespace";
  if (file.status === "A" || file.status === "?") return "empty_file";
  if (file.status === "D") return "empty_deleted";
  return "mode";
}

function TextDiff({
  data,
  review,
  scope,
  file,
  mode,
  ignoreWhitespace,
  wholeFile,
  notes,
  onBusy,
}: FileDiffProps & { data: Extract<ForkFileDiffResult, { kind: "patch" | "added" }> }) {
  const { t } = useT("workbench");
  const { addNote, editNote, removeNote } = useReviewStore.getState();
  const rows: SplitDiffRow[] = useMemo(
    () => (data.kind === "patch" ? rowsFromPatch(data.patch) : data.content ? rowsFromAddedFile(data.content) : []),
    [data],
  );
  const placed = useMemo(() => notes.map((note) => ({ note, spans: placeNote(rows, note) })), [notes, rows]);
  const folded = useMemo(
    () => foldRows(rows, placed.flatMap(({ spans }) => (spans ? [spans] : [])), wholeFile),
    [rows, placed, wholeFile],
  );
  const [expanded, expand] = useExpandedCollapseIds();
  const items = useRenderedDiffItems(folded, expanded);
  const slots = useMemo(() => diffLineSlots(items, mode), [items, mode]);

  const [range, setRange] = useState<DiffLineRange | null>(null);
  const [draft, setDraft] = useState<{ range: DiffLineRange; spans: NoteSpans; quote: string } | null>(null);

  const { threads, decorations } = useMemo(() => {
    const threads = new Map<number, { side: DiffLineSide; note: ReviewNote; spans: NoteSpans }[]>();
    const decorations = new Map<string, DiffLineDecoration>();
    for (const { note, spans } of placed) {
      const lines = spans && findDiffRange(slots, spans);
      const last = lines?.at(-1);
      if (!spans || !lines || !last) continue;
      for (const line of lines) decorations.set(line.key, { annotated: true });
      threads.set(last.itemIndex, [...(threads.get(last.itemIndex) ?? []), { side: last.side, note, spans }]);
    }
    return { threads, decorations };
  }, [placed, slots]);

  if (rows.length === 0) return <Notice>{t(($) => $.review.empty[emptyReason(file, ignoreWhitespace)])}</Notice>;

  const draftEnd = draft ? resolveDiffRange(slots, mode, draft.range).at(-1) : undefined;
  const stopDraft = () => {
    setDraft(null);
    setRange(null);
    onBusy(false);
  };
  const lost = placed.filter(({ spans }) => spans === null);
  const card = (note: ReviewNote, spans: NoteSpans | null) => (
    <NoteCard
      key={note.id}
      note={note}
      spans={spans}
      onEdit={(body) => editNote(review, note.id, body)}
      onRemove={() => removeNote(review, note.id)}
    />
  );

  return (
    <>
      {lost.length > 0 ? (
        <div className="flex flex-col gap-2 border-b p-2">{lost.map(({ note }) => card(note, null))}</div>
      ) : null}
      <GitHubSplitDiff
        items={items}
        mode={mode}
        language={languageForPath(file.path)}
        virtualize={items.length > VIRTUAL_ROWS}
        // Lines read as code, not as a table: no rule under each of them.
        className={cn("[&_[data-change-diff-side]]:border-b-0", items.length > VIRTUAL_ROWS && "max-h-[75vh]")}
        expandUnchangedLabel={(count) => t(($) => $.review.unchanged_lines, { count })}
        onExpandCollapse={expand}
        lineSelection={{
          textSelection: true,
          range,
          onRangeChange: setRange,
          onCommit: (next) => {
            const anchor = diffRangeAnchor(resolveDiffRange(slots, mode, next));
            if (!anchor) return;
            setRange(next);
            setDraft({ range: next, spans: { before: anchor.before, after: anchor.after }, quote: anchor.quote });
            onBusy(true);
          },
          onCancel: stopDraft,
          lineLabel: (side, line) => side === "before" ? t(($) => $.notes.write_old, { line }) : t(($) => $.notes.write_new, { line }),
          decorations,
          renderAfterItem: (index) => {
            const written = threads.get(index);
            const writing = draft && draftEnd?.itemIndex === index;
            if (!written && !writing) return null;
            return (
              <>
                {written?.map(({ side, note, spans }) => (
                  <DiffThreadRow key={note.id} layout={mode} side={side}>
                    {card(note, spans)}
                  </DiffThreadRow>
                ))}
                {writing ? (
                  <DiffThreadRow layout={mode} side={draftEnd.side}>
                    <NoteComposer
                      spans={draft.spans}
                      onCancel={stopDraft}
                      onSave={(body) => {
                        addNote(review, {
                          id: createSafeId(),
                          path: file.path,
                          ...draft.spans,
                          quote: draft.quote,
                          body,
                          comparison: describeScope(scope, t),
                          createdAt: Date.now(),
                        });
                        stopDraft();
                      }}
                    />
                  </DiffThreadRow>
                ) : null}
              </>
            );
          },
        }}
      />
    </>
  );
}

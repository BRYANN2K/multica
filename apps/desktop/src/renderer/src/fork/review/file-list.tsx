// The left column of a review: every changed file, as folders or a flat list.

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Check, ChevronDown, Folder, List, ListTree, MessageSquare, Search, X } from "@multica/ui/icons";
import { isImeComposing } from "@multica/core/utils";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import type { ForkChangedFile } from "@shared/fork-workbench";
import { ChangeMark, LineCounts } from "../shared/change-mark";
import { splitPath, treeRows, type ReviewNote } from "./review-model";
import { useReviewStore } from "./review-store";

export function FileList({
  files,
  active,
  isViewed,
  notes,
  onPick,
  filterRef,
}: {
  files: ForkChangedFile[];
  active: string;
  isViewed: (file: ForkChangedFile) => boolean;
  notes: ReviewNote[];
  onPick: (path: string) => void;
  filterRef: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useT("workbench");
  const fileList = useReviewStore((state) => state.fileList);
  const setReview = useReviewStore((state) => state.set);
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const list = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return words.length === 0
      ? files
      : files.filter((file) => words.every((word) => file.path.toLowerCase().includes(word)));
  }, [files, query]);
  const rows = useMemo(
    () =>
      fileList === "tree"
        ? treeRows(shown, query ? new Set() : closed)
        : shown.map((file) => ({ key: file.path, depth: 0, name: "", file, dir: "", count: 1 })),
    [shown, closed, fileList, query],
  );
  const noted = useMemo(() => Map.groupBy(notes, (note) => note.path), [notes]);
  const viewedCount = files.filter(isViewed).length;

  // Keep the file being read visible in the list as the review scrolls.
  useEffect(() => {
    // By hand: scrollIntoView would also move the column, and the queue with it.
    const box = list.current;
    const row = box?.querySelector("[aria-current=true]");
    if (!box || !row) return;
    const around = box.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    if (at.top < around.top) box.scrollTop -= around.top - at.top;
    else if (at.bottom > around.bottom) box.scrollTop += at.bottom - around.bottom;
  }, [active]);

  return (
    <div className="flex min-h-52 flex-1 flex-col @max-2xl/changes:max-h-64">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b pr-1.5 pl-3">
        <Search className="size-3.5 shrink-0 text-faint-foreground" />
        <input
          ref={filterRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (isImeComposing(event)) return;
            if (event.key === "Escape") {
              setQuery("");
              event.currentTarget.blur();
            }
            if (event.key === "Enter" && shown[0]) onPick(shown[0].path);
          }}
          aria-label={t(($) => $.review.filter_label)}
          placeholder={t(($) => $.review.key.filter)}
          className="min-w-0 flex-1 bg-transparent px-1 text-label outline-none placeholder:text-muted-foreground"
        />
        {query ? (
          <IconButton size="icon-xs" label={t(($) => $.review.filter_clear)} onClick={() => setQuery("")}>
            <X />
          </IconButton>
        ) : null}
        <IconButton
          size="icon-xs"
          label={fileList === "tree" ? t(($) => $.review.as_list) : t(($) => $.review.as_folders)}
          onClick={() => setReview({ fileList: fileList === "tree" ? "flat" : "tree" })}
        >
          {fileList === "tree" ? <List /> : <ListTree />}
        </IconButton>
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1">
        {rows.length === 0 ? (
          <p className="px-2 py-3 text-caption text-muted-foreground">{t(($) => $.review.no_file)}</p>
        ) : null}
        {rows.map(({ key, depth, name, file, dir, count }) => {
          const indent = { paddingLeft: 6 + depth * 12 };
          if (!file) {
            const open = query !== "" || !closed.has(dir);
            return (
              <button
                key={key}
                type="button"
                aria-expanded={open}
                style={indent}
                title={dir}
                onClick={() => {
                  const next = new Set(closed);
                  if (!next.delete(dir)) next.add(dir);
                  setClosed(next);
                }}
                className="flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-caption text-muted-foreground outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <ChevronDown className={cn("size-3 shrink-0", !open && "-rotate-90")} />
                <Folder className="size-3.5 shrink-0" />
                <span className="truncate">{name}</span>
                {open ? null : <span className="ml-auto text-micro tabular-nums">{count}</span>}
              </button>
            );
          }
          const viewed = isViewed(file);
          const parts = splitPath(file.path);
          return (
            <button
              key={key}
              type="button"
              aria-current={file.path === active}
              title={file.path}
              style={indent}
              onClick={() => onPick(file.path)}
              className={cn(
                "flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-label outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                file.path === active && "bg-muted hover:bg-muted",
                viewed && "text-muted-foreground",
              )}
            >
              <ChangeMark status={file.status} />
              <span className="min-w-0 flex-1 truncate">
                {parts.name}
                {fileList === "flat" && parts.dir ? (
                  <span className="ml-1.5 text-micro text-muted-foreground">{parts.dir.slice(0, -1)}</span>
                ) : null}
              </span>
              {noted.has(file.path) ? <MessageSquare className="size-3 shrink-0 text-brand" /> : null}
              {viewed ? (
                <Check className="size-3 shrink-0 text-success" />
              ) : (
                <LineCounts added={file.additions} removed={file.deletions} />
              )}
            </button>
          );
        })}
      </div>
      <div className="shrink-0 border-t px-3 py-2">
        <div className="flex justify-between text-micro text-muted-foreground tabular-nums">
          <span>{t(($) => $.review.viewed_of, { read: viewedCount, total: files.length })}</span>
          <LineCounts
            added={files.reduce((sum, file) => sum + file.additions, 0)}
            removed={files.reduce((sum, file) => sum + file.deletions, 0)}
          />
        </div>
        <div className="mt-1.5 h-0.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full origin-left bg-success transition-transform duration-150 ease-ui-out motion-reduce:transition-none"
            style={{ transform: `scaleX(${files.length ? viewedCount / files.length : 0})` }}
          />
        </div>
      </div>
    </div>
  );
}

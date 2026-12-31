// Changed files as one continuous page: the list on the left, every diff on
// the right, notes and progress. The Diffs tab and the review of an issue are
// this view with something different to compare.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  GitBranch,
  PanelLeft,
  RefreshCw,
  Rows2,
  Settings2,
} from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { useContainerSplitMode } from "@multica/views/common/split-diff";
import { useT } from "@multica/views/i18n";
import type { ForkChangedFile, ForkChangesResult, ForkReviewScope } from "@shared/fork-workbench";
import { explain } from "../shared/known-errors";
import { Message } from "../shared/message";
import { scopeKey } from "../shared/queries";
import { ResizeHandle } from "../shared/resize-handle";
import { FileList } from "./file-list";
import { FileSection, isFolded } from "./file-section";
import { treeOrder, type ReviewNote } from "./review-model";
import { foldsOf, notesOf, useReviewStore, viewedOf } from "./review-store";
import { placeOf, useReviewScroll } from "./use-review-scroll";

const NO_FILES: ForkChangedFile[] = [];
const NO_NOTES: ReviewNote[] = [];
const LIST_WIDTH = 280;

/** A file shown from another commit than the rest, such as the one read last. */
export interface FilePart {
  scope: ForkReviewScope;
  ends: Pick<ForkChangesResult, "baseSha" | "headSha">;
  file: ForkChangedFile;
  label: string;
}

export interface ChangesViewProps {
  /** What notes and progress are filed under. */
  review: string;
  root: string;
  bare: boolean;
  /** Null until it is known what to compare. */
  scope: ForkReviewScope | null;
  changes: Pick<ForkChangesResult, "baseSha" | "headSha" | "files"> | undefined;
  error?: string;
  /** What is compared, and the page's own controls. */
  toolbar: (reveal: (path: string) => void) => ReactNode;
  tools?: (reveal: (path: string) => void) => ReactNode;
  /** Above the file list. */
  aside?: ReactNode;
  /** Under it. */
  asideEnd?: ReactNode;
  /** Above the first file. */
  intro?: (reveal: (path: string) => void) => ReactNode;
  footer?: (reveal: (path: string) => void) => ReactNode;
  empty: ReactNode;
  /** Paths in the order to read them, for the flat list and its page. Folders have their own. */
  order?: readonly string[];
  /** Shown instead of the whole change of a file. */
  parts?: ReadonlyMap<string, FilePart>;
  refreshing: boolean;
  onRefresh: () => void;
}

export function ChangesView({
  review,
  root,
  bare,
  scope,
  changes,
  error,
  toolbar,
  tools,
  aside,
  asideEnd,
  intro,
  footer,
  empty,
  order,
  parts,
  refreshing,
  onRefresh,
}: ChangesViewProps) {
  const { t } = useT("workbench");
  const layout = useReviewStore((state) => state.layout);
  const ignoreWhitespace = useReviewStore((state) => state.ignoreWhitespace);
  const listOpen = useReviewStore((state) => state.listOpen);
  const listWidth = useReviewStore((state) => state.listWidth);
  const active = useReviewStore((state) => state.active[review] ?? "");
  const viewed = useReviewStore(viewedOf(review));
  const folds = useReviewStore(foldsOf(review));
  const notes = useReviewStore(notesOf(review));
  const jump = useReviewStore((state) => state.jump);
  const { set, setActive, setFolds, setViewed } = useReviewStore.getState();

  const flat = useReviewStore((state) => state.fileList === "flat");
  const files = useMemo(() => {
    const found = treeOrder(changes?.files ?? NO_FILES);
    if (!flat || !order) return found;
    const place = new Map(order.map((path, i) => [path, i]));
    return found.toSorted((a, b) => (place.get(a.path) ?? Infinity) - (place.get(b.path) ?? Infinity));
  }, [changes?.files, flat, order]);
  const notesByPath = useMemo(() => Map.groupBy(notes, (note) => note.path), [notes]);
  const isViewed = useCallback((file: ForkChangedFile) => viewed[file.path] === file.signature, [viewed]);

  const scroller = useRef<HTMLDivElement>(null);
  const [scrollerElement, setScrollerElement] = useState<HTMLDivElement | null>(null);
  const attachScroller = useCallback((element: HTMLDivElement | null) => {
    scroller.current = element;
    setScrollerElement(element);
  }, []);
  const filter = useRef<HTMLInputElement>(null);
  const fits = useContainerSplitMode(scroller);
  const mode = layout === "split" && fits.mode === "split" ? "split" : "unified";

  const onRead = useCallback((path: string) => setActive(review, path), [review, setActive]);
  const view = scope ? `${review}:${scopeKey(scope)}` : "";
  const goTo = useReviewScroll(view, scroller, onRead, scrollerElement && files);

  // Back from another tab: return to the line that was being read, or to its
  // file. The first one needs no scrolling, and what stands above it would be
  // missed. Another comparison starts at the top: it has no file in view yet.
  const restored = useRef("");
  useEffect(() => {
    if (files.length === 0 || restored.current === view) return;
    restored.current = view;
    const at = files.findIndex((file) => file.path === active);
    const place = active ? placeOf(view) : undefined;
    if (place && files.some((file) => file.path === place.path)) goTo(place.path, place.offset);
    else if (at > 0) goTo(active);
    else {
      onRead(files[0]!.path);
      scroller.current?.scrollTo({ top: 0 });
    }
  }, [files, view, active, goTo, onRead]);

  const reveal = useCallback(
    (path: string) => {
      setFolds(review, { [path]: false });
      goTo(path);
    },
    [review, setFolds, goTo],
  );
  const jumped = useRef(0);
  useEffect(() => {
    if (!jump || jump.root !== review || jump.seq === jumped.current || files.length === 0) return;
    jumped.current = jump.seq;
    reveal(jump.path);
  }, [jump, review, files, reveal]);

  const foldAll = (folded: boolean) =>
    setFolds(review, Object.fromEntries(files.map((file) => [file.path, folded])));

  const at = files.findIndex((file) => file.path === active);
  const current = files[at];
  const step = (by: number) => {
    const file = files[at + by];
    if (file) goTo(file.path);
  };
  const actions: Record<string, () => void> = {
    j: () => step(1),
    k: () => step(-1),
    v: () => {
      if (!current) return;
      const mark = !isViewed(current);
      setViewed(review, current.path, mark ? current.signature : null, changes?.headSha);
      if (mark) step(1);
    },
    x: () => {
      if (current) setFolds(review, { [current.path]: !isFolded(current, folds[current.path], isViewed(current)) });
    },
    d: () => set({ layout: layout === "split" ? "unified" : "split" }),
    "/": () => {
      set({ listOpen: true });
      requestAnimationFrame(() => filter.current?.focus());
    },
  };
  const onKey = useRef<(event: KeyboardEvent) => void>(() => {});
  onKey.current = (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("input, textarea, [contenteditable=true], [role=dialog], [role=menu]")) return;
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey.current(event);
    // Capture: the app has single-key shortcuts of its own.
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, []);

  return (
    <div className="@container/changes flex h-full min-h-0 flex-col">
      <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-3 py-1.5">
        <IconButton
          size="icon-xs"
          label={listOpen ? t(($) => $.review.list_hide) : t(($) => $.review.list_show)}
          aria-pressed={listOpen}
          onClick={() => set({ listOpen: !listOpen })}
        >
          <PanelLeft />
        </IconButton>
        {toolbar(reveal)}
        <div className="ml-auto flex items-center gap-1">
          {tools?.(reveal)}
          <IconButton
            size="icon-xs"
            label={layout === "split" ? t(($) => $.review.one_column) : t(($) => $.review.side_by_side)}
            onClick={() => set({ layout: layout === "split" ? "unified" : "split" })}
          >
            {layout === "split" ? <Rows2 /> : <Columns2 />}
          </IconButton>
          <IconButton size="icon-xs" label={t(($) => $.common.refresh)} onClick={onRefresh}>
            <RefreshCw className={refreshing ? "animate-spin motion-reduce:animate-none" : undefined} />
          </IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger render={<IconButton size="icon-xs" label={t(($) => $.review.options)} />}>
              <Settings2 />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuCheckboxItem
                checked={ignoreWhitespace}
                onCheckedChange={(checked) => set({ ignoreWhitespace: checked })}
              >
                {t(($) => $.review.ignore_whitespace)}
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => foldAll(false)}>
                <ChevronsUpDown />
                {t(($) => $.review.unfold_all)}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => foldAll(true)}>
                <ChevronsDownUp />
                {t(($) => $.review.fold_all)}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {(
                [
                  ["next", "J", "j"],
                  ["previous", "K", "k"],
                  ["viewed", "V", "v"],
                  ["fold", "X", "x"],
                  ["layout", "D", "d"],
                  ["filter", "/", "/"],
                ] as const
              ).map(([word, shown, key]) => (
                <DropdownMenuItem key={key} onClick={actions[key]}>
                  {t(($) => $.review.key[word])}
                  <DropdownMenuShortcut>{shown}</DropdownMenuShortcut>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 @max-2xl/changes:flex-col">
        {listOpen && (aside || files.length > 0) ? (
          <aside aria-label={t(($) => $.review.files)} className="relative flex shrink-0 flex-col border-r @max-2xl/changes:max-h-[45%] @max-2xl/changes:w-full! @max-2xl/changes:border-r-0 @max-2xl/changes:border-b" style={{ width: listWidth }}>
            {/* What stands above the list is seen whole; the column scrolls when it is taller. */}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @max-2xl/changes:[&>nav]:max-h-52 @max-2xl/changes:*:shrink-0">
              {aside}
              {files.length > 0 ? (
                <FileList
                  files={files}
                  active={active}
                  isViewed={isViewed}
                  notes={notes}
                  onPick={reveal}
                  filterRef={filter}
                />
              ) : null}
              {asideEnd}
            </div>
            <div className="@max-2xl/changes:hidden">
              <ResizeHandle
                label={t(($) => $.review.list_resize)}
                edge="right"
                width={listWidth}
                min={200}
                max={520}
                initial={LIST_WIDTH}
                onResize={(width) => set({ listWidth: width })}
              />
            </div>
          </aside>
        ) : null}
        <div ref={attachScroller} data-tab-scroll-root="review" tabIndex={-1} className="relative min-w-0 flex-1 overflow-y-auto outline-none">
          <div className="min-h-full">
            {intro?.(reveal)}
            {error ? (
              <Message
                icon={GitBranch}
                title={t(($) => $.review.changes_error)}
                action={
                  <Button variant="outline" size="xs" onClick={onRefresh}>
                    {t(($) => $.common.try_again)}
                  </Button>
                }
              >
                {explain(t, error)}
              </Message>
            ) : !scope || !changes ? (
              <div className="flex justify-center py-16">
                <Spinner className="size-4 text-muted-foreground" />
              </div>
            ) : files.length === 0 ? (
              empty
            ) : (
              files.map((file) => {
                const part = parts?.get(file.path);
                return (
                  <FileSection
                    key={`${view}:${file.path}`}
                    review={review}
                    root={root}
                    bare={bare}
                    scope={part?.scope ?? scope}
                    ends={part?.ends ?? changes}
                    file={part?.file ?? file}
                    part={part ? <span className="shrink-0 text-micro text-brand">{part.label}</span> : null}
                    mode={mode}
                    ignoreWhitespace={ignoreWhitespace}
                    viewed={isViewed(file)}
                    fold={folds[file.path]}
                    notes={notesByPath.get(file.path) ?? NO_NOTES}
                    scroller={scrollerElement}
                  />
                );
              })
            )}
          </div>
        </div>
      </div>
      {footer?.(reveal)}
    </div>
  );
}

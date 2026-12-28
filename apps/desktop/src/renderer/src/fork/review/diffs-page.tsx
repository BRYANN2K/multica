// The Diffs tab: read everything a branch, a commit or the working copy
// changes as one continuous page, and leave notes on it.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronsDownUp,
  ChevronsUpDown,
  Columns2,
  FolderGit2,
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
import type { ForkChangedFile, ForkGitRefsResult, ForkProjectEntry, ForkReviewScope } from "@shared/fork-workbench";
import { Message } from "../shared/message";
import { changesOptions, forkKeys, initialScopeOptions, isLive, refsOptions, scopeKey } from "../shared/queries";
import { ResizeHandle } from "../shared/resize-handle";
import { SourcePicker } from "../shared/source-picker";
import { useSource } from "../shared/use-source";
import { FileList } from "./file-list";
import { FileSection, isFolded } from "./file-section";
import { NotesPopover } from "./notes-popover";
import { describeScope, treeOrder, type ReviewNote } from "./review-model";
import { foldsOf, notesOf, useReviewStore, viewedOf } from "./review-store";
import { ScopeBar, ScopeSuggestions } from "./scope-bar";
import { useReviewScroll } from "./use-review-scroll";

const NO_FILES: ForkChangedFile[] = [];
const NO_NOTES: ReviewNote[] = [];
const LIST_WIDTH = 280;

export function DiffsPage() {
  const { source, loading } = useSource();
  const refs = useQuery(refsOptions(source?.isGitRepo ? source.path : ""));

  let body = (
    <div className="flex flex-1 items-center justify-center">
      <Spinner className="size-4 text-muted-foreground" />
    </div>
  );
  if (!loading && !source) {
    body = (
      <Message icon={FolderGit2} title="No folder for this project yet">
        Pick a folder above, or attach a repository to the project.
      </Message>
    );
  } else if (source && !source.isGitRepo) {
    body = (
      <Message icon={GitBranch} title="Not a git repository">
        {source.path}
      </Message>
    );
  } else if (refs.data && !refs.data.ok) {
    body = (
      <Message icon={GitBranch} title="This repository could not be read">
        {refs.data.error}
      </Message>
    );
  } else if (source && refs.data) {
    return <Review key={source.path} source={source} refs={refs.data} />;
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center border-b px-3">
        <SourcePicker />
      </div>
      {body}
    </div>
  );
}

function Review({ source, refs }: { source: ForkProjectEntry; refs: ForkGitRefsResult }) {
  const root = source.path;
  const client = useQueryClient();
  const initial = useQuery(initialScopeOptions(root, refs));
  const chosen = useReviewStore((state) => state.scopes[root]);
  const scope = chosen ?? initial.data ?? null;

  const layout = useReviewStore((state) => state.layout);
  const ignoreWhitespace = useReviewStore((state) => state.ignoreWhitespace);
  const listOpen = useReviewStore((state) => state.listOpen);
  const listWidth = useReviewStore((state) => state.listWidth);
  const active = useReviewStore((state) => state.active[root] ?? "");
  const viewed = useReviewStore(viewedOf(root));
  const folds = useReviewStore(foldsOf(root));
  const notes = useReviewStore(notesOf(root));
  const jump = useReviewStore((state) => state.jump);
  const { set, setScope, setActive, setFolds, setViewed } = useReviewStore.getState();

  const changes = useQuery(changesOptions(root, scope, ignoreWhitespace));
  const files = useMemo(() => treeOrder(changes.data?.files ?? NO_FILES), [changes.data?.files]);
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

  const onRead = useCallback((path: string) => setActive(root, path), [root, setActive]);
  const goTo = useReviewScroll(scroller, onRead, scrollerElement && files);

  // Back from another tab: return to the file that was being read.
  const restored = useRef("");
  const view = scope ? scopeKey(scope) : "";
  useEffect(() => {
    if (files.length === 0 || restored.current === view) return;
    restored.current = view;
    const path = files.some((file) => file.path === active) ? active : files[0]!.path;
    goTo(path);
  }, [files, view, active, goTo]);

  const reveal = useCallback(
    (path: string) => {
      setFolds(root, { [path]: false });
      goTo(path);
    },
    [root, setFolds, goTo],
  );
  const jumped = useRef(0);
  useEffect(() => {
    if (!jump || jump.root !== root || jump.seq === jumped.current || files.length === 0) return;
    jumped.current = jump.seq;
    reveal(jump.path);
  }, [jump, root, files, reveal]);

  const foldAll = (folded: boolean) =>
    setFolds(root, Object.fromEntries(files.map((file) => [file.path, folded])));

  const refresh = () => void client.invalidateQueries({ queryKey: forkKeys.repo(root) });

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
      setViewed(root, current.path, mark ? current.signature : null);
      if (mark) step(1);
    },
    x: () => {
      if (current) setFolds(root, { [current.path]: !isFolded(current, folds[current.path], isViewed(current)) });
    },
    s: () => set({ layout: layout === "split" ? "unified" : "split" }),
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

  const change = (next: ForkReviewScope) => setScope(root, next);
  const ends = changes.data;
  const failed = changes.data && !changes.data.ok ? changes.data.error : changes.error?.message;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-3 py-1.5">
        <IconButton
          size="icon-xs"
          label={listOpen ? "Hide file list" : "Show file list"}
          aria-pressed={listOpen}
          onClick={() => set({ listOpen: !listOpen })}
        >
          <PanelLeft />
        </IconButton>
        <SourcePicker />
        {scope ? <ScopeBar root={root} refs={refs} scope={scope} onChange={change} /> : null}
        <div className="ml-auto flex items-center gap-1">
          <NotesPopover
            root={root}
            title={`Review of ${refs.currentBranch || source.name}`}
            worktreeTask={source.worktreeTask}
            onJump={(note) => reveal(note.path)}
          />
          <IconButton
            size="icon-xs"
            label={layout === "split" ? "Show as one column" : "Show side by side"}
            onClick={() => set({ layout: layout === "split" ? "unified" : "split" })}
          >
            {layout === "split" ? <Rows2 /> : <Columns2 />}
          </IconButton>
          <IconButton size="icon-xs" label="Refresh" onClick={refresh}>
            <RefreshCw className={changes.isFetching && !(scope && isLive(scope)) ? "animate-spin motion-reduce:animate-none" : undefined} />
          </IconButton>
          <DropdownMenu>
            <DropdownMenuTrigger render={<IconButton size="icon-xs" label="Review options" />}>
              <Settings2 />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuCheckboxItem
                checked={ignoreWhitespace}
                onCheckedChange={(checked) => set({ ignoreWhitespace: checked })}
              >
                Ignore whitespace
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => foldAll(false)}>
                <ChevronsUpDown />
                Unfold all files
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => foldAll(true)}>
                <ChevronsDownUp />
                Fold all files
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {(
                [
                  ["Next file", "J", "j"],
                  ["Previous file", "K", "k"],
                  ["Mark viewed", "V", "v"],
                  ["Fold file", "X", "x"],
                  ["Switch layout", "S", "s"],
                  ["Filter files", "/", "/"],
                ] as const
              ).map(([label, shown, key]) => (
                <DropdownMenuItem
                  key={key}
                  onClick={actions[key]}
                >
                  {label}
                  <DropdownMenuShortcut>{shown}</DropdownMenuShortcut>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {listOpen && files.length > 0 ? (
          <aside aria-label="Changed files" className="relative flex shrink-0 flex-col border-r" style={{ width: listWidth }}>
            <FileList
              files={files}
              active={active}
              isViewed={isViewed}
              notes={notes}
              onPick={reveal}
              filterRef={filter}
            />
            <ResizeHandle
              label="Resize file list"
              edge="right"
              width={listWidth}
              min={200}
              max={520}
              initial={LIST_WIDTH}
              onResize={(width) => set({ listWidth: width })}
            />
          </aside>
        ) : null}
        <div
          ref={attachScroller}
          tabIndex={-1}
          className="relative min-w-0 flex-1 overflow-y-auto outline-none"
        >
          <div className="min-h-full">
            {failed ? (
              <Message
                icon={GitBranch}
                title="These changes could not be read"
                action={
                  <Button variant="outline" size="xs" onClick={refresh}>
                    Try again
                  </Button>
                }
              >
                {failed}
              </Message>
            ) : !scope || !ends ? (
              <div className="flex justify-center py-16">
                <Spinner className="size-4 text-muted-foreground" />
              </div>
            ) : files.length === 0 ? (
              <Message
                icon={GitBranch}
                title="Nothing changed here"
                action={<ScopeSuggestions refs={refs} scope={scope} onChange={change} />}
              >
                {`Compared: ${describeScope(scope)}.`}
              </Message>
            ) : (
              files.map((file) => (
                <FileSection
                  key={`${view}:${file.path}`}
                  root={root}
                  bare={refs.isBare}
                  scope={scope}
                  ends={ends}
                  file={file}
                  mode={mode}
                  ignoreWhitespace={ignoreWhitespace}
                  viewed={isViewed(file)}
                  fold={folds[file.path]}
                  notes={notesByPath.get(file.path) ?? NO_NOTES}
                  scroller={scrollerElement}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

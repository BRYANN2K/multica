// One file of a review: a header that stays in view while its diff scrolls,
// and the diff itself, drawn only while it is near the screen.

import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ChevronDown, Copy, FileCode, MessageSquare, UnfoldVertical } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import { FORK_WORKTREE_HEAD, type ForkChangedFile, type ForkChangesResult, type ForkReviewScope } from "@shared/fork-workbench";
import { ChangeMark, LineCounts } from "../shared/change-mark";
import { OpenInEditor } from "../shared/open-in-editor";
import { openFile } from "../shared/open-tab";
import { FileDiff } from "./file-diff";
import { splitPath, startsFolded, type ReviewNote } from "./review-model";
import { useReviewStore, type DiffLayoutMode } from "./review-store";

/** How far past the screen files are kept drawn. */
const KEEP_MARGIN = "1200px 0px";

/** Room a diff will probably take, so the scrollbar is about right before it is read. */
function guessHeight(file: ForkChangedFile, mode: DiffLayoutMode): number {
  const lines =
    mode === "split" ? Math.max(file.additions, file.deletions) : file.additions + file.deletions;
  return Math.min(4000, 24 * (lines + 12));
}

/** The commit or branch the new side of the diff can be read from. */
export function headRef(scope: ForkReviewScope): string {
  if (scope.kind === "commit") return scope.sha;
  if (scope.kind === "range") return scope.head;
  if (scope.kind === "branch" && scope.head !== FORK_WORKTREE_HEAD) return scope.head;
  return "";
}

/** Folded by hand, or because there is nothing left to read. */
export function isFolded(file: ForkChangedFile, fold: boolean | undefined, viewed: boolean): boolean {
  return fold ?? (viewed || startsFolded(file));
}

export interface FileSectionProps {
  /** What notes and progress are filed under. */
  review: string;
  root: string;
  bare: boolean;
  scope: ForkReviewScope;
  ends: Pick<ForkChangesResult, "baseSha" | "headSha">;
  file: ForkChangedFile;
  mode: DiffLayoutMode;
  ignoreWhitespace: boolean;
  viewed: boolean;
  /** Set once the reader folded or opened the file by hand. */
  fold: boolean | undefined;
  notes: ReviewNote[];
  scroller: HTMLElement | null;
  /** Said next to the name, when only part of the changes is shown. */
  part?: ReactNode;
}

export const FileSection = memo(function FileSection(props: FileSectionProps) {
  const { t } = useT("workbench");
  const { review, root, bare, scope, file, mode, viewed, fold, notes, scroller } = props;
  const { setFolds, setViewed } = useReviewStore.getState();
  const section = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [height, setHeight] = useState<number | null>(null);
  const [wholeFile, setWholeFile] = useState(false);

  const folded = isFolded(file, fold, viewed);
  const { dir, name } = splitPath(file.path);
  const ref = headRef(scope);
  const onDisk = !bare && ref === "" && file.status !== "D";

  useEffect(() => {
    if (!section.current || !scroller) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const next = entry!.isIntersecting;
        // Remember the room it took before putting it away.
        if (!next && body.current) setHeight(body.current.offsetHeight);
        setNear(next);
      },
      { root: scroller, rootMargin: KEEP_MARGIN },
    );
    observer.observe(section.current);
    return () => observer.disconnect();
  }, [scroller]);

  // The room a file took in the other layout says nothing about this one.
  useEffect(() => setHeight(null), [mode, wholeFile, file.signature]);

  const copyPath = () =>
    void copyText(file.path).then((ok) =>
      ok ? toast.success(t(($) => $.common.copied)) : toast.error(t(($) => $.common.copy_failed)),
    );

  return (
    <section ref={section} data-review-path={file.path} aria-label={file.path} className="border-b">
      <header
        className={cn(
          "group/file sticky top-0 z-10 flex h-9 items-center gap-1.5 bg-page-canvas pr-3 pl-1.5",
          !folded && "border-b",
        )}
      >
        <button
          type="button"
          aria-expanded={!folded}
          onClick={() => setFolds(review, { [file.path]: !folded })}
          className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <ChevronDown
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-ui-out motion-reduce:transition-none",
              folded && "-rotate-90",
            )}
          />
          <ChangeMark status={file.status} />
          <span className={cn("flex min-w-0 text-label", viewed && "text-muted-foreground")} title={file.path}>
            {file.previousPath ? (
              <span className="mr-1.5 max-w-60 truncate text-muted-foreground">{file.previousPath} →</span>
            ) : null}
            <span className="truncate text-muted-foreground">{dir}</span>
            <span className="shrink-0 font-medium">{name}</span>
          </span>
          <LineCounts added={file.additions} removed={file.deletions} className="ml-1" />
          {props.part}
          {notes.length > 0 ? (
            <span className="flex shrink-0 items-center gap-1 text-micro text-brand">
              <MessageSquare className="size-3" />
              {notes.length}
            </span>
          ) : null}
        </button>
        <div className="flex shrink-0 items-center opacity-0 transition-opacity duration-150 ease-ui-out group-focus-within/file:opacity-100 group-hover/file:opacity-100">
          {folded || file.binary ? null : (
            <IconButton
              size="icon-xs"
              label={wholeFile ? t(($) => $.review.changes_only) : t(($) => $.review.whole_file)}
              aria-pressed={wholeFile}
              onClick={() => setWholeFile(!wholeFile)}
              className={wholeFile ? "text-brand" : undefined}
            >
              <UnfoldVertical />
            </IconButton>
          )}
          <IconButton size="icon-xs" label={t(($) => $.common.copy_path)} onClick={copyPath}>
            <Copy />
          </IconButton>
          {file.status === "D" ? null : (
            <IconButton
              size="icon-xs"
              label={t(($) => $.review.open_tab)}
              onClick={() => openFile({ root, path: file.path, ref }, { newTab: true })}
            >
              <FileCode />
            </IconButton>
          )}
          {onDisk ? <OpenInEditor path={`${root}/${file.path}`} /> : null}
        </div>
        <label className="ml-1 flex shrink-0 cursor-pointer items-center gap-1.5 text-caption text-muted-foreground select-none">
          <Checkbox
            checked={viewed}
            onCheckedChange={(checked) => setViewed(review, file.path, checked ? file.signature : null, props.ends.headSha)}
          />
          {t(($) => $.review.viewed)}
        </label>
      </header>
      {folded ? null : (
        <div ref={body} style={near || busy ? undefined : { height: height ?? guessHeight(file, mode) }}>
          {near || busy ? (
            <FileDiff
              review={review}
              root={root}
              scope={scope}
              ends={props.ends}
              file={file}
              mode={mode}
              ignoreWhitespace={props.ignoreWhitespace}
              wholeFile={wholeFile}
              notes={notes}
              onBusy={setBusy}
            />
          ) : null}
        </div>
      )}
      {folded && startsFolded(file) && !viewed ? (
        <div className="flex items-center justify-center gap-2 border-t py-3 text-caption text-muted-foreground">
          {t(($) => $.review.folded_long)}
          <Button variant="outline" size="xs" onClick={() => setFolds(review, { [file.path]: false })}>
            {t(($) => $.review.load_diff)}
          </Button>
        </div>
      ) : null}
    </section>
  );
});

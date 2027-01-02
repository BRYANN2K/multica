// The panel on the right of every tab: the project's files, a search through
// their content, and what is not committed yet.

import { useContext, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronsDownUp, FolderGit2, GitBranch, RefreshCw, Search, X } from "@multica/ui/icons";
import { isImeComposing } from "@multica/core/utils";
import { useT } from "@multica/views/i18n";
import { cn } from "@multica/ui/lib/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { IconButton } from "@multica/ui/components/common/icon-button";
import type { ForkGrepMatch, ForkProjectEntry, ForkStatusMap } from "@shared/fork-workbench";
import { splitTabUrl, useActiveTabUrl } from "@/stores/tab-store";
import { ChangeMark, LineCounts } from "../shared/change-mark";
import { explain } from "../shared/known-errors";
import { Message } from "../shared/message";
import { openDiffs } from "../shared/open-tab";
import { Picker } from "../shared/picker";
import {
  changesOptions,
  fileSearchOptions,
  forkKeys,
  grepOptions,
  refsOptions,
  statusOptions,
} from "../shared/queries";
import { ResizeHandle } from "../shared/resize-handle";
import { Segments } from "../shared/segments";
import { FetchFooter, SourcePicker, branchGroups } from "../shared/source-picker";
import { useSource } from "../shared/use-source";
import { useWorkbenchStore, type FilesPanelTab } from "../shared/workbench-store";
import { splitPath, treeOrder } from "../review/review-model";
import { useReviewStore } from "../review/review-store";
import { Directory, FileRow, FilesInPlace, useOpenFromClick } from "./file-tree";
import { useFilesStore } from "./files-store";

const PANEL_WIDTH = 300;
const NO_STATUS: ForkStatusMap = {};
const ON_DISK = "__on_disk__";
const UNCOMMITTED = { kind: "working", area: "all" } as const;

/** Path of the file shown by the tab in front, when it belongs to `root`. */
function useActiveFile(root: string): string {
  const url = useActiveTabUrl() ?? "";
  const place = useContext(FilesInPlace);
  if (place) return place.file?.root === root ? place.file.path : "";
  const { pathname, suffix } = splitTabUrl(url);
  if (pathname.split("/")[2] !== "file") return "";
  const query = new URLSearchParams(suffix);
  return query.get("root") === root ? (query.get("path") ?? "") : "";
}

export function FilesPanel({ className }: { className?: string }) {
  const open = useWorkbenchStore((state) => state.panelOpen);
  return open ? <OpenPanel className={className} /> : null;
}

function OpenPanel({ className }: { className?: string }) {
  const { t } = useT("workbench");
  const width = useWorkbenchStore((state) => state.panelWidth);
  const setWidth = useWorkbenchStore((state) => state.setPanelWidth);
  const { source, loading } = useSource();
  return (
    <aside aria-label={t(($) => $.files.panel)} className={cn("relative mr-2 mb-2 shrink-0", className)} style={{ width }}>
      <ResizeHandle
        label={t(($) => $.files.resize)}
        edge="left"
        width={width}
        min={220}
        max={640}
        initial={PANEL_WIDTH}
        onResize={setWidth}
      />
      <div data-window-pane className="flex h-full flex-col overflow-hidden rounded-page bg-page-canvas shadow-page ring-hairline ring-page-border">
        <div className="flex h-11 shrink-0 items-center border-b px-2">
          <SourcePicker className="max-w-none flex-1" />
        </div>
        {source ? (
          <PanelBody key={source.path} source={source} />
        ) : loading ? (
          <div className="flex justify-center py-8">
            <Spinner className="size-4 text-muted-foreground" />
          </div>
        ) : (
          <Message icon={FolderGit2} title={t(($) => $.diffs.no_folder)}>
            {t(($) => $.diffs.no_folder_hint)}
          </Message>
        )}
      </div>
    </aside>
  );
}

/** The files of one folder, a search in them and what is not committed. */
export function PanelBody({ source }: { source: ForkProjectEntry }) {
  const { t } = useT("workbench");
  const root = source.path;
  const client = useQueryClient();
  const live = source.isGitRepo && !source.isBare;
  const picked = useWorkbenchStore((state) => state.panelTab);
  const tab = picked === "changes" && !live ? "files" : picked;
  const openPanel = useWorkbenchStore((state) => state.openPanel);
  const gitRef = useWorkbenchStore((state) => state.refs[root] ?? "");
  const pickRef = useWorkbenchStore((state) => state.pickRef);
  const refs = useQuery({ ...refsOptions(root), enabled: source.isGitRepo });
  const status = useQuery(statusOptions(root, live && gitRef === "")).data ?? NO_STATUS;
  const changed = Object.keys(status).length;

  const tabs: ReadonlyArray<readonly [FilesPanelTab, string]> = [
    ["files", t(($) => $.tab.files)],
    ["search", t(($) => $.files.search)],
    ...(live ? [["changes", changed ? t(($) => $.files.changes_n, { count: changed }) : t(($) => $.files.changes)] as const] : []),
  ];

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 px-2 pt-2">
        <Segments label={t(($) => $.files.view)} value={tab} options={tabs} onChange={openPanel} />
        <IconButton
          size="icon-xs"
          label={t(($) => $.common.refresh)}
          className="ml-auto"
          onClick={() => void client.invalidateQueries({ queryKey: forkKeys.repo(root) })}
        >
          <RefreshCw />
        </IconButton>
      </div>
      {source.isGitRepo && tab !== "changes" ? (
        <div className="flex shrink-0 px-2 pt-2">
          <Picker
            label={t(($) => $.files.branch)}
            icon={GitBranch}
            className="max-w-none flex-1"
            text={
              <span className="font-mono">
                {gitRef || refs.data?.currentBranch || (source.isBare ? refs.data?.defaultBase : "") || t(($) => $.files.on_disk)}
              </span>
            }
            value={gitRef || ON_DISK}
            placeholder={t(($) => $.scope.search_branches)}
            groups={branchGroups(t, refs.data, [
              source.isBare
                ? { value: ON_DISK, label: t(($) => $.files.default_branch), detail: refs.data?.defaultBase }
                : { value: ON_DISK, label: t(($) => $.files.on_disk), detail: refs.data?.currentBranch },
            ])}
            onPick={(ref) => pickRef(root, ref === ON_DISK ? "" : ref)}
            footer={() => <FetchFooter root={root} />}
          />
        </div>
      ) : null}
      {tab === "files" ? <FilesTab root={root} gitRef={gitRef} status={status} /> : null}
      {tab === "search" ? <SearchTab root={root} gitRef={gitRef} /> : null}
      {tab === "changes" ? <ChangesTab root={root} /> : null}
    </>
  );
}

function SearchField({
  label,
  value,
  onChange,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  const { t } = useT("workbench");
  return (
    <label className="mx-2 mt-2 flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 focus-within:border-ring">
      <Search className="size-3.5 shrink-0 text-faint-foreground" />
      <input
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !isImeComposing(event)) onChange("");
        }}
        aria-label={label}
        placeholder={label}
        className="min-w-0 flex-1 bg-transparent text-label outline-none placeholder:text-muted-foreground"
      />
      {value ? (
        <IconButton size="icon-xs" label={t(($) => $.common.clear)} className="-mr-1.5" onClick={() => onChange("")}>
          <X />
        </IconButton>
      ) : null}
    </label>
  );
}

const Note = ({ children }: { children: string }) => (
  <p className="px-2 py-3 text-caption text-muted-foreground">{children}</p>
);

function FilesTab({ root, gitRef, status }: { root: string; gitRef: string; status: ForkStatusMap }) {
  const { t } = useT("workbench");
  const [text, setText] = useState("");
  const query = useDeferredValue(text.trim());
  const found = useQuery(fileSearchOptions(root, query, gitRef));
  const active = useActiveFile(root);
  const reveal = useFilesStore((state) => state.reveal);
  const collapse = useFilesStore((state) => state.collapse);

  useEffect(() => {
    if (active) reveal(root, active);
  }, [root, active, reveal]);

  return (
    <>
      <div className="flex shrink-0 items-end">
        <div className="min-w-0 flex-1">
          <SearchField label={t(($) => $.files.find_file)} value={text} onChange={setText} />
        </div>
        <IconButton size="icon-xs" label={t(($) => $.files.close_folders)} className="mr-2 mb-0.5" onClick={() => collapse(root)}>
          <ChevronsDownUp />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {query ? (
          found.data?.length === 0 ? (
            <Note>{t(($) => $.files.no_file)}</Note>
          ) : (
            found.data?.map((path) => {
              const { dir, name } = splitPath(path);
              return (
                <FileRow
                  key={path}
                  root={root}
                  gitRef={gitRef}
                  path={path}
                  name={name}
                  detail={dir.slice(0, -1)}
                  depth={0}
                  mark={status[path]}
                  active={path === active}
                />
              );
            })
          )
        ) : (
          <Directory root={root} gitRef={gitRef} status={status} active={active} path="" depth={0} />
        )}
      </div>
    </>
  );
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const start = text.trimStart();
  const at = start.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return start;
  // Keep the match in view on a long line.
  const from = Math.max(0, at - 12);
  return (
    <>
      {from > 0 ? "…" : ""}
      {start.slice(from, at)}
      <mark className="rounded-xs bg-warning/30 text-foreground">{start.slice(at, at + query.length)}</mark>
      {start.slice(at + query.length)}
    </>
  );
}

function SearchTab({ root, gitRef }: { root: string; gitRef: string }) {
  const { t } = useT("workbench");
  const openFromClick = useOpenFromClick();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 200);
    return () => clearTimeout(timer);
  }, [text]);
  const found = useQuery(grepOptions(root, query, gitRef));
  const groups = useMemo(
    () => [...Map.groupBy(found.data?.matches ?? [], (match: ForkGrepMatch) => match.path)],
    [found.data],
  );
  const total = found.data?.matches.length ?? 0;

  return (
    <>
      <SearchField autoFocus label={t(($) => $.files.search_in)} value={text} onChange={setText} />
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {query.length < 2 ? (
          <Note>{t(($) => $.files.too_short)}</Note>
        ) : found.data?.error ? (
          <Note>{explain(t, found.data.error)}</Note>
        ) : !found.data ? (
          <Note>{t(($) => $.files.searching)}</Note>
        ) : total === 0 ? (
          <Note>{t(($) => $.files.no_match)}</Note>
        ) : (
          <>
            <p className="px-2 py-1 text-micro text-muted-foreground tabular-nums">
              {t(($) => $.files.in_files, {
                count: groups.length,
                matches: found.data.truncated
                  ? t(($) => $.files.first_matches, { count: total })
                  : t(($) => $.files.matches, { count: total }),
              })}
            </p>
            {groups.map(([path, matches]) => {
              const { dir, name } = splitPath(path);
              return (
                <section key={path} className="mb-1.5">
                  <h3 className="truncate px-2 py-1 text-caption font-medium" title={path}>
                    {name}
                    <span className="ml-1.5 text-micro font-normal text-muted-foreground">{dir.slice(0, -1)}</span>
                  </h3>
                  {matches.map((match) => (
                    <button
                      key={match.line}
                      type="button"
                      onClick={(event) => openFromClick(event, { root, path, ref: gitRef, line: match.line })}
                      className="flex w-full gap-2 rounded-md px-2 py-0.5 text-left font-mono text-micro outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <span className="w-8 shrink-0 text-right text-muted-foreground tabular-nums">{match.line}</span>
                      <span className="truncate">
                        <Highlighted text={match.text} query={query} />
                      </span>
                    </button>
                  ))}
                </section>
              );
            })}
          </>
        )}
      </div>
    </>
  );
}

function ChangesTab({ root }: { root: string }) {
  const { t } = useT("workbench");
  const changes = useQuery(changesOptions(root, UNCOMMITTED, false));
  const files = useMemo(() => treeOrder(changes.data?.files ?? []), [changes.data?.files]);
  const { setScope, requestJump } = useReviewStore.getState();
  const review = (path?: string) => {
    setScope(root, UNCOMMITTED);
    if (path) requestJump(root, path);
    openDiffs();
  };

  if (changes.data && !changes.data.ok) return <Note>{changes.data.error ? explain(t, changes.data.error) : t(($) => $.files.changes_error)}</Note>;
  if (!changes.data) return null;
  if (files.length === 0) return <Message icon={GitBranch} title={t(($) => $.files.nothing_uncommitted)} />;
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5">
        {files.map((file) => {
          const { dir, name } = splitPath(file.path);
          return (
            <button
              key={file.path}
              type="button"
              title={file.path}
              onClick={() => review(file.path)}
              className="flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-left text-label outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <ChangeMark status={file.status} />
              <span className="min-w-0 flex-1 truncate">
                {name}
                <span className="ml-1.5 text-micro text-muted-foreground">{dir.slice(0, -1)}</span>
              </span>
              <LineCounts added={file.additions} removed={file.deletions} />
            </button>
          );
        })}
      </div>
      <div className="shrink-0 border-t p-2">
        <Button variant="outline" size="xs" className="w-full" onClick={() => review()}>
          {t(($) => $.files.review_all)}
        </Button>
      </div>
    </>
  );
}

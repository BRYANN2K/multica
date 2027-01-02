// The project's folders, read one level at a time and kept current while open.

import { createContext, useContext, useEffect, useRef, type MouseEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Folder, FolderOpen } from "@multica/ui/icons";
import { fileIcon } from "@multica/views/editor";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import type { ForkChangeStatus, ForkStatusMap } from "@shared/fork-workbench";
import { ChangeMark } from "../shared/change-mark";
import { openFile, type FileTarget } from "../shared/open-tab";
import { directoryOptions } from "../shared/queries";
import { openDirsOf, useFilesStore } from "./files-store";

const ROW =
  "flex h-7 w-full items-center gap-1.5 rounded-md pr-2 text-left text-label outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

const indent = (depth: number) => ({ paddingLeft: 6 + depth * 12 });

export interface TreeProps {
  root: string;
  gitRef: string;
  status: ForkStatusMap;
  /** The file in the tab in front. */
  active: string;
}

/** Set where the files are read beside their tree, in one page: what is read, and how to read another. */
export const FilesInPlace = createContext<{ file: FileTarget | null; read: (file: FileTarget) => void } | null>(null);

/** Plain click reuses the file tab in front, or the page's own place; ⌘-click opens another. */
export function useOpenFromClick(): (event: MouseEvent, target: FileTarget) => void {
  const place = useContext(FilesInPlace);
  return (event, target) => {
    const newTab = event.metaKey || event.ctrlKey;
    if (place && !newTab) place.read(target);
    else openFile(target, { newTab });
  };
}

export function FileRow({
  root,
  gitRef,
  path,
  name,
  detail,
  depth,
  mark,
  active,
}: {
  root: string;
  gitRef: string;
  path: string;
  name: string;
  detail?: string;
  depth: number;
  mark?: ForkChangeStatus;
  active: boolean;
}) {
  const Icon = fileIcon("", name);
  const openFromClick = useOpenFromClick();
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) row.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <button
      ref={row}
      type="button"
      title={path}
      aria-current={active}
      style={indent(depth)}
      onClick={(event) => openFromClick(event, { root, path, ref: gitRef })}
      className={cn(ROW, active && "bg-muted hover:bg-muted", mark === "D" && "line-through")}
    >
      <span className="w-3 shrink-0" />
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">
        {name}
        {detail ? <span className="ml-1.5 text-micro text-muted-foreground">{detail}</span> : null}
      </span>
      {mark ? <ChangeMark status={mark} /> : null}
    </button>
  );
}

export function Directory({ path, depth, ...tree }: TreeProps & { path: string; depth: number }) {
  const { t } = useT("workbench");
  const { root, gitRef, status, active } = tree;
  const { data, error } = useQuery(directoryOptions(root, path, gitRef));
  const open = useFilesStore(openDirsOf(root));
  const toggle = useFilesStore((state) => state.toggle);

  const note = (text: string) => (
    <p style={indent(depth)} className="py-1 pl-6 text-caption text-muted-foreground">
      {text}
    </p>
  );
  if (error) return note(t(($) => $.files.folder_error));
  if (!data) return null;
  if (data.length === 0) return note(t(($) => $.files.empty_folder));

  const changed = Object.keys(status);
  return data.map((entry) => {
    if (entry.kind === "file") {
      return (
        <FileRow
          key={entry.name}
          root={root}
          gitRef={gitRef}
          path={entry.relativePath}
          name={entry.name}
          depth={depth}
          mark={status[entry.relativePath]}
          active={active === entry.relativePath}
        />
      );
    }
    const isOpen = open.has(entry.relativePath);
    const touched = changed.some((file) => file.startsWith(`${entry.relativePath}/`));
    const Icon = isOpen ? FolderOpen : Folder;
    return (
      <div key={entry.name}>
        <button
          type="button"
          aria-expanded={isOpen}
          style={indent(depth)}
          onClick={() => toggle(root, entry.relativePath)}
          className={ROW}
        >
          <ChevronDown className={cn("size-3 shrink-0 text-muted-foreground", !isOpen && "-rotate-90")} />
          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{entry.name}</span>
          {touched ? (
            <span title={t(($) => $.files.has_changes)} aria-label={t(($) => $.files.has_changes)} className="size-1.5 rounded-full bg-warning" />
          ) : null}
        </button>
        {isOpen ? <Directory {...tree} path={entry.relativePath} depth={depth + 1} /> : null}
      </div>
    );
  });
}

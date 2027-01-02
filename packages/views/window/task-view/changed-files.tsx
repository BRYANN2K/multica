"use client";

/** The list of changed files beside a diff, whatever the files come from. */

import type { ReactNode } from "react";
import { FileCode } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";

export interface ListedFile {
  key: string;
  path: string;
  additions?: number;
  deletions?: number;
}

export function ChangedFiles({
  label,
  files,
  selected,
  onSelect,
  header,
  footer,
}: {
  label: string;
  files: readonly ListedFile[];
  selected: string | null;
  onSelect: (key: string) => void;
  header: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <nav aria-label={label} className="flex min-h-0 w-38 shrink-0 flex-col overflow-y-auto border-r px-1.5 py-2 text-caption @3xl/changes:w-52">
      <div className="flex flex-col gap-1.5 px-2 pb-1.5 text-muted-foreground">{header}</div>
      <ul>
        {files.map((file) => {
          const name = file.path.slice(file.path.lastIndexOf("/") + 1);
          return (
            <li key={file.key}>
              <button
                type="button"
                title={file.path}
                aria-current={file.key === selected}
                onClick={() => onSelect(file.key)}
                onKeyDown={(event) => {
                  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
                  if (!step) return;
                  event.preventDefault();
                  const buttons = [...(event.currentTarget.closest("ul")?.querySelectorAll("button") ?? [])];
                  const next = buttons[buttons.indexOf(event.currentTarget) + step];
                  next?.focus();
                  next?.click();
                }}
                className={cn(
                  "flex w-full items-center gap-1.75 rounded-md px-2 py-1.25 text-left leading-4 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  file.key === selected && "bg-surface-selected hover:bg-surface-selected",
                )}
              >
                <FileCode aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="shrink-0 font-mono text-micro tabular-nums">
                  {file.additions ? <span className="text-success">+{file.additions}</span> : null}
                  {file.deletions ? <span className="ml-1 text-destructive">−{file.deletions}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {footer}
    </nav>
  );
}

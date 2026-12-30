// The file tab: read one file, find in it, point at its lines.

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, FileSearch, GitBranch, Search } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { ReadonlyContent } from "@multica/views/editor";
import { useT } from "@multica/views/i18n";
import type { ForkFileReadResult } from "@shared/fork-workbench";
import { FindBar } from "../shared/find-bar";
import { explain } from "../shared/known-errors";
import { Message } from "../shared/message";
import { OpenInEditor } from "../shared/open-in-editor";
import { openDiffs } from "../shared/open-tab";
import { fileOptions, statusOptions } from "../shared/queries";
import { Segments } from "../shared/segments";
import { useWorkbenchStore } from "../shared/workbench-store";
import { splitPath } from "../review/review-model";
import { BesideButton, InBeside, ownsKeys } from "../window/beside-button";
import { useReviewStore } from "../review/review-store";
import { CodeView, findMatches, type CodeViewHandle } from "./code-view";

const NO_LINES: string[] = [];
const MB = 1_048_576;


export function FilePage() {
  const [params] = useSearchParams();
  return <FileScreen params={params} />;
}

export function FileScreen({ params }: { params: URLSearchParams }) {
  const { t } = useT("workbench");
  const root = params.get("root") ?? "";
  const path = params.get("path") ?? "";
  const ref = params.get("ref") ?? "";
  const line = Number(params.get("line")) || 0;
  const openPanel = useWorkbenchStore((state) => state.openPanel);
  const file = useQuery(fileOptions(root, path, ref));

  if (!root || !path) {
    return (
      <Message
        icon={FileSearch}
        title={t(($) => $.files.none_open)}
        action={
          <Button variant="outline" size="xs" onClick={() => openPanel("files")}>
            {t(($) => $.files.browse)}
          </Button>
        }
      />
    );
  }
  if (!file.data) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="size-4 text-muted-foreground" />
      </div>
    );
  }
  return <OpenFile key={`${root}:${ref}:${path}`} root={root} path={path} gitRef={ref} line={line} file={file.data} />;
}

function OpenFile({
  root,
  path,
  gitRef,
  line,
  file,
}: {
  root: string;
  path: string;
  gitRef: string;
  line: number;
  file: ForkFileReadResult;
}) {
  const { t } = useT("workbench");
  const copy = (text: string) =>
    void copyText(text).then((ok) =>
      ok ? toast.success(t(($) => $.common.copied)) : toast.error(t(($) => $.common.copy_failed)),
    );
  const { dir, name } = splitPath(path);
  const markdown = /\.(md|mdx|markdown)$/i.test(path);
  const canPreview = (markdown || Boolean(file.imageDataUrl)) && Boolean(file.content);
  const [view, setView] = useState<"preview" | "code">(canPreview && !line ? "preview" : "code");
  const showCode = file.ok && !file.binary && (view === "code" || !canPreview);

  const code = useRef<CodeViewHandle>(null);
  const [selection, setSelection] = useState<[number, number] | null>(line ? [line, line] : null);
  const anchor = useRef(line || 1);
  const lines = useMemo(() => {
    if (!file.content) return NO_LINES;
    const all = file.content.replace(/\r\n/g, "\n").split("\n");
    if (all.at(-1) === "") all.pop();
    return all;
  }, [file.content]);

  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const findField = useRef<HTMLInputElement>(null);
  const beside = useContext(InBeside);
  const matches = useMemo(() => (finding ? findMatches(lines, query) : []), [finding, lines, query]);
  const at = matches.length ? current % matches.length : 0;

  useEffect(() => {
    if (!line) return;
    setView("code");
    setSelection([line, line]);
    anchor.current = line;
    requestAnimationFrame(() => code.current?.scrollToLine(line));
  }, [line]);

  const target = matches[at]?.line;
  useEffect(() => {
    if (target) code.current?.scrollToLine(target);
  }, [target, at]);

  const step = (by: number) => {
    if (matches.length) setCurrent((at + by + matches.length) % matches.length);
  };

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f" || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      if (!ownsKeys(event, beside)) return;
      event.preventDefault();
      event.stopPropagation();
      setView("code");
      setFinding(true);
      requestAnimationFrame(() => findField.current?.select());
    };
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [beside]);

  const select = useCallback((next: number, extend: boolean) => {
    if (!extend) anchor.current = next;
    setSelection([Math.min(anchor.current, next), Math.max(anchor.current, next)]);
  }, []);

  const status = useQuery(statusOptions(root, gitRef === "")).data?.[path];
  const showChanges = () => {
    const review = useReviewStore.getState();
    review.setScope(root, { kind: "working", area: "all" });
    review.requestJump(root, path);
    openDiffs();
  };
  const reference = selection
    ? `${path}:${selection[0] === selection[1] ? selection[0] : selection.join("-")}`
    : path;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-11 shrink-0 items-center gap-1.5 border-b px-3">
        <span className="flex min-w-0 text-label" title={path}>
          <span className="truncate text-muted-foreground">{dir}</span>
          <span className="shrink-0 font-medium">{name}</span>
        </span>
        {gitRef ? (
          <span className="flex min-w-0 items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-micro text-muted-foreground">
            <GitBranch className="size-3 shrink-0" />
            <span className="truncate">{gitRef}</span>
          </span>
        ) : null}
        {selection ? (
          <Button variant="ghost" size="xs" onClick={() => copy(reference)}>
            <Copy />
            {selection[0] === selection[1] ? t(($) => $.notes.line, { line: selection[0] }) : t(($) => $.notes.lines, { lines: selection.join("-") })}
          </Button>
        ) : null}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {status && status !== "D" ? (
            <Button variant="outline" size="xs" onClick={showChanges}>
              {t(($) => $.files.show_changes)}
            </Button>
          ) : null}
          {canPreview ? (
            <Segments
              label={t(($) => $.files.show_as)}
              value={view}
              options={[
                ["preview", t(($) => $.files.preview)],
                ["code", t(($) => $.files.code)],
              ]}
              onChange={setView}
            />
          ) : null}
          {showCode ? (
            <IconButton
              size="icon-xs"
              label={`${t(($) => $.files.find_in)} (⌘F)`}
              onClick={() => {
                setFinding(true);
                requestAnimationFrame(() => findField.current?.focus());
              }}
            >
              <Search />
            </IconButton>
          ) : null}
          <IconButton size="icon-xs" label={t(($) => $.common.copy_path)} onClick={() => copy(path)}>
            <Copy />
          </IconButton>
          {file.fullPath ? <OpenInEditor path={file.fullPath} /> : null}
          <BesideButton />
        </div>
      </header>

      {finding && showCode ? (
        <FindBar
          ref={findField}
          label={t(($) => $.files.find_in)}
          query={query}
          found={{ at: at + 1, count: matches.length }}
          onQuery={(next) => {
            setQuery(next);
            setCurrent(0);
          }}
          onStep={step}
          onClose={() => setFinding(false)}
        />
      ) : null}
      {file.truncated ? (
        <p className="shrink-0 border-b bg-warning/10 px-3 py-1.5 text-caption">
          {t(($) => $.files.truncated, {
            size: (file.size / MB).toFixed(1),
            shown: Math.round((file.content?.length ?? 0) / MB),
          })}
        </p>
      ) : null}

      {!file.ok ? (
        <Message icon={FileSearch} title={t(($) => $.files.read_error)}>
          {file.error && explain(t, file.error)}
        </Message>
      ) : showCode ? (
        lines.length === 0 ? (
          <Message title={t(($) => $.files.empty_file)} />
        ) : (
          <CodeView
            ref={code}
            path={path}
            lines={lines}
            selection={selection}
            onSelect={select}
            matches={matches}
            matchLength={query.length}
            current={at}
          />
        )
      ) : file.imageDataUrl ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/30 p-6">
          <img
            src={file.imageDataUrl}
            alt={name}
            className="max-h-full max-w-full bg-[repeating-conic-gradient(var(--muted)_0_25%,var(--border)_0_50%)] bg-size-[16px_16px] object-contain"
          />
        </div>
      ) : markdown && file.content ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-6 py-8">
            <ReadonlyContent content={file.content.replace(/^---\n[\s\S]*?\n---\n/, "")} />
          </div>
        </div>
      ) : (
        <Message icon={FileSearch} title={t(($) => $.files.binary)}>
          {t(($) => $.files.binary_hint, { size: (file.size / 1024).toFixed(0) })}
        </Message>
      )}
    </div>
  );
}

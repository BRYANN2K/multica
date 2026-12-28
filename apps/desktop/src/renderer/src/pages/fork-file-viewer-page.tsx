// Fork-only full-page File Viewer tab opened when clicking a file in the
// right-docked Files panel (`/:workspaceSlug/file?root=...&path=...&ref=...`).

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Copy, ExternalLink, FileCode, GitBranch, RefreshCw } from "@multica/ui/icons";
import { copyText } from "@multica/ui/lib/clipboard";
import type { ForkFileReadResult } from "@shared/fork-workbench";

export function ForkFileViewerPage() {
  const [searchParams] = useSearchParams();
  const root = searchParams.get("root") || "";
  const relPath = searchParams.get("path") || "";
  const gitRef = searchParams.get("ref") || "";

  const [fileData, setFileData] = useState<ForkFileReadResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [defaultOpenerId, setDefaultOpenerId] = useState<string | null>(null);

  const loadFile = useCallback(async () => {
    if (!root || !relPath) return;
    setLoading(true);
    try {
      const res = await window.desktopAPI.forkWorkbench.readFile(
        root,
        relPath,
        gitRef || undefined,
      );
      setFileData(res);
    } finally {
      setLoading(false);
    }
  }, [root, relPath, gitRef]);

  useEffect(() => {
    void loadFile();
    void window.desktopAPI
      .listLocalFileOpeners()
      .then((res) => {
        const preferred = res.openers.find((o) => o.kind === "editor") ?? res.openers[0];
        if (preferred) setDefaultOpenerId(preferred.id);
      })
      .catch(() => {});
  }, [loadFile]);

  const lines = fileData?.ok && !fileData.binary ? fileData.content.split("\n") : [];

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/20 px-3 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-mono font-medium text-foreground">
            {relPath || "No file selected"}
          </span>
          {gitRef && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              <GitBranch className="size-2.5" />
              {gitRef}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {fileData?.ok && (
            <span className="hidden text-[11px] text-muted-foreground sm:inline">
              {fileData.lineCount} lines · {(fileData.size / 1024).toFixed(1)} KB
              {fileData.truncated ? " (truncated)" : ""}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadFile()}
            className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            title="Reload file"
          >
            <RefreshCw className="size-3" />
          </button>
          {fileData?.fullPath && (
            <button
              type="button"
              onClick={() =>
                void copyText(fileData.fullPath).then((ok) => {
                  if (ok) toast.success("Copied absolute path");
                })
              }
              className="flex h-6 items-center gap-1 rounded border border-border px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Copy className="size-3" />
              Path
            </button>
          )}
          {fileData?.ok && !fileData.binary && (
            <button
              type="button"
              onClick={() =>
                void copyText(fileData.content).then((ok) => {
                  if (ok) toast.success("Copied content");
                })
              }
              className="flex h-6 items-center gap-1 rounded border border-border px-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Copy className="size-3" />
              Copy
            </button>
          )}
          {fileData?.fullPath && defaultOpenerId && (
            <button
              type="button"
              onClick={() =>
                void window.desktopAPI.openLocalFile(fileData.fullPath, defaultOpenerId)
              }
              className="flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-muted"
            >
              <ExternalLink className="size-3" />
              Open in Editor
            </button>
          )}
        </div>
      </div>

      {!root || !relPath ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          Open the Files panel on the right and click a file to view it full-page.
        </div>
      ) : loading && !fileData ? (
        <div className="p-4 text-xs text-muted-foreground">Loading {relPath}…</div>
      ) : fileData && !fileData.ok ? (
        <div className="p-4 text-xs text-destructive">{fileData.error}</div>
      ) : fileData?.binary ? (
        <div className="p-4 text-xs text-muted-foreground">
          Binary file ({(fileData.size / 1024).toFixed(1)} KB)
          {fileData.fullPath ? " — click Open in Editor." : "."}
        </div>
      ) : (
        <div className="flex-1 overflow-auto font-mono text-xs leading-5">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((line, idx) => (
                <tr key={idx} className="hover:bg-muted/30">
                  <td className="w-12 select-none border-r border-border/50 px-2.5 text-right text-[11px] text-muted-foreground/60 tabular-nums">
                    {idx + 1}
                  </td>
                  <td className="whitespace-pre px-3 text-foreground">{line}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

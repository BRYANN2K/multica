import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import type { ForkBrowserConsoleEntry } from "@shared/fork-workbench";
import { Segments } from "../shared/segments";
import { SidePane } from "./side-pane";

const TONE: Partial<Record<ForkBrowserConsoleEntry["level"], string>> = {
  error: "bg-destructive/10 text-destructive",
  warn: "bg-warning/10",
};

export function BrowserLogs({
  webContentsId,
  active,
  onClose,
}: {
  webContentsId: number;
  active: boolean;
  onClose: () => void;
}) {
  const { t } = useT("workbench");
  const [tab, setTab] = useState<"console" | "network">("console");
  const [problems, setProblems] = useState(false);
  const { data } = useQuery({
    queryKey: ["fork", "browser-logs", webContentsId],
    queryFn: () => window.desktopAPI.forkWorkbench.getBrowserLogs(webContentsId),
    staleTime: 0,
    refetchInterval: active ? 1000 : false,
  });
  const lines = (data?.console ?? []).filter((entry) => !problems || entry.level === "error" || entry.level === "warn");
  const requests = (data?.network ?? []).filter((entry) => !problems || entry.error || entry.statusCode >= 400);
  const empty = (tab === "console" ? lines : requests).length === 0;

  return (
    <SidePane
      title={
        <Segments
          label={t(($) => $.browser.log)}
          value={tab}
          options={[
            ["console", t(($) => $.browser.console)],
            ["network", t(($) => $.browser.network)],
          ]}
          onChange={setTab}
        />
      }
      tools={
        <Segments
          label={t(($) => $.common.show)}
          value={problems ? "problems" : "all"}
          options={[
            ["all", t(($) => $.browser.all)],
            ["problems", t(($) => $.browser.problems)],
          ]}
          onChange={(next) => setProblems(next === "problems")}
        />
      }
      onClose={onClose}
    >
      {/* Newest at the bottom, and kept in view while more arrive. */}
      <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto font-mono text-micro">
        <div>
          {empty ? <p className="p-3 font-sans text-caption text-muted-foreground">{t(($) => $.common.nothing_yet)}</p> : null}
          {tab === "console"
            ? lines.map((entry, index) => (
                <p key={index} className={cn("border-b px-3 py-1 break-words whitespace-pre-wrap", TONE[entry.level])}>
                  {entry.message}
                  {entry.source ? (
                    <span className="ml-2 text-muted-foreground">
                      {entry.source.split("/").at(-1)?.split("?")[0]}:{entry.line}
                    </span>
                  ) : null}
                </p>
              ))
            : requests.map((entry, index) => {
                const failed = Boolean(entry.error) || entry.statusCode >= 400;
                return (
                  <p key={index} title={entry.url} className={cn("flex gap-2 border-b px-3 py-1", failed && TONE.error)}>
                    <span className="w-7 shrink-0 tabular-nums">{entry.statusCode || "ERR"}</span>
                    <span className="w-10 shrink-0 text-muted-foreground">{entry.method}</span>
                    <span className="truncate">{entry.error ? `${entry.error} ` : ""}{entry.url}</span>
                  </p>
                );
              })}
        </div>
      </div>
    </SidePane>
  );
}

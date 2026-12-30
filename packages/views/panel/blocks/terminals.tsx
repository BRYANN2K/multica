"use client";

import { IconButton } from "@multica/ui/components/common/icon-button";
import { Square, Terminal } from "@multica/ui/icons";
import { useMinuteNow } from "../../common/use-now";
import { formatDuration } from "../../dashboard/utils";
import { useT } from "../../i18n";
import { useWindowHost } from "../../window";
import { BlockFrame, ROW, StateDot, type BlockProps } from "./frame";

/** Terminals left running on this computer, with who holds them. */
export function TerminalsBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  const host = useWindowHost();
  const now = useMinuteNow();
  if (!host || host.terminals.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.terminals)} icon={Terminal}>
      {host.terminals.map((terminal) => (
        <div key={terminal.id} className={ROW}>
          <StateDot tone="success" />
          <button
            type="button"
            className="min-w-0 flex-1 truncate rounded-xs text-left hover:underline focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
            onClick={() => host.open({ kind: "terminal", id: terminal.id })}
          >
            {terminal.title}
          </button>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {terminal.agentName ?? (terminal.startedAt ? formatDuration((now - terminal.startedAt) / 1000, t(($) => $.time.under_minute)) : null)}
          </span>
          <IconButton size="icon-xs" className="text-destructive" label={t(($) => $.terminals.stop, { name: terminal.title })} onClick={() => host.stopTerminal(terminal.id)}>
            <Square />
          </IconButton>
        </div>
      ))}
    </BlockFrame>
  );
}

"use client";

import { IconButton } from "@multica/ui/components/common/icon-button";
import { Square, Terminal } from "@multica/ui/icons";
import { useSecondNow } from "../../common/use-now";
import { useDurationFormat } from "../../common/duration";
import { useT } from "../../i18n";
import { useWindowHost } from "../../window";
import { BlockFrame, ROW, StateDot, type BlockProps } from "./frame";

/** Terminals left running on this computer, with who holds them. */
export function TerminalsBlock({ block }: BlockProps) {
  const { formatDuration } = useDurationFormat();
  const { t } = useT("panel");
  const { t: tWindow } = useT("window");
  const host = useWindowHost();
  const now = useSecondNow(!!host?.terminals.length);
  if (!host || host.terminals.length === 0) return null;
  // About a project, its terminals come first and the others are said to be elsewhere.
  const project = host.place.projectId;
  const here = project ? host.terminals.filter((terminal) => terminal.projectId === project) : host.terminals;
  const elsewhere = project ? host.terminals.filter((terminal) => terminal.projectId !== project) : [];
  const rows = (list: typeof host.terminals) =>
    list.map((terminal) => (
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
            {terminal.agentName ?? (terminal.startedAt ? formatDuration(now - terminal.startedAt) : null)}
          </span>
          <IconButton size="icon-xs" className="text-destructive" label={t(($) => $.terminals.stop, { name: terminal.title })} onClick={() => host.stopTerminal(terminal.id)}>
            <Square />
          </IconButton>
        </div>
    ));
  return (
    <BlockFrame block={block} title={t(($) => $.block.terminals)} icon={Terminal}>
      {rows(here)}
      {elsewhere.length > 0 && (
        <>
          <h4 className="px-1 pt-1 text-caption font-medium text-muted-foreground">{tWindow(($) => $.side.elsewhere)}</h4>
          {rows(elsewhere)}
        </>
      )}
    </BlockFrame>
  );
}

import type { Ref } from "react";
import { isImeComposing } from "@multica/core/utils";
import { ArrowDown, ArrowUp, Search, X } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { useT } from "@multica/views/i18n";

/** The find row of a file, a terminal or a web page. */
export function FindBar({
  ref,
  label,
  query,
  found,
  onQuery,
  onStep,
  onClose,
}: {
  ref?: Ref<HTMLInputElement>;
  label: string;
  query: string;
  /** Null until the first answer. */
  found: { at: number; count: number } | null;
  onQuery: (query: string) => void;
  onStep: (direction: 1 | -1) => void;
  onClose: () => void;
}) {
  const { t } = useT("workbench");
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b bg-muted/40 px-3">
      <Search className="size-3.5 text-faint-foreground" />
      <input
        ref={ref}
        autoFocus
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "Enter") onStep(event.shiftKey ? -1 : 1);
          if (event.key === "Escape") onClose();
        }}
        aria-label={label}
        placeholder={label}
        className="min-w-0 flex-1 bg-transparent px-1 text-label outline-none placeholder:text-muted-foreground"
      />
      <span className="text-micro text-muted-foreground tabular-nums">
        {query && found ? (found.count ? t(($) => $.find.position, { at: found.at, count: found.count }) : t(($) => $.find.none)) : null}
      </span>
      <IconButton size="icon-xs" label={t(($) => $.find.previous)} disabled={!query} onClick={() => onStep(-1)}>
        <ArrowUp />
      </IconButton>
      <IconButton size="icon-xs" label={t(($) => $.find.next)} disabled={!query} onClick={() => onStep(1)}>
        <ArrowDown />
      </IconButton>
      <IconButton size="icon-xs" label={t(($) => $.common.close)} onClick={onClose}>
        <X />
      </IconButton>
    </div>
  );
}

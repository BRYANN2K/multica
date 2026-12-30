"use client";

import { useMemo, useState, type FocusEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { Input } from "@multica/ui/components/ui/input";
import { cn } from "@multica/ui/lib/utils";
import type { RuntimeModel } from "@multica/core/types";
import { ConstructMark } from "../../../common/construct-mark";
import { useT } from "../../../i18n";
import { firstRows, modelSections } from "./choices";

/** Below this many models the list reads at a glance and needs no search. */
export const SEARCH_FROM = 8;
/** Rows drawn at once: a catalog of hundreds grows as it is scrolled. */
const PAGE = 60;

export function ModelList({
  models,
  recent,
  current,
  search,
  onSearch,
  searchRef,
  listRef,
  disabled,
  onPick,
  onLook,
  onPointerMoveRow,
  onBlur,
  onPointerLeave,
  status,
}: {
  models: RuntimeModel[];
  recent: string[];
  /** The agent's own model, when this list is its runtime's. */
  current: string | null;
  search: string;
  onSearch: (value: string) => void;
  searchRef: Ref<HTMLInputElement>;
  listRef: Ref<HTMLDivElement>;
  disabled: boolean;
  onPick: (id: string) => void;
  onLook: (id: string) => void;
  onPointerMoveRow: (id: string, event: PointerEvent) => void;
  onBlur: (event: FocusEvent) => void;
  onPointerLeave: () => void;
  /** Said in place of the rows: discovering, or what went wrong. */
  status: ReactNode;
}) {
  const { t, i18n } = useT("model");
  const { t: tChat } = useT("chat");
  const searchable = models.length >= SEARCH_FROM;
  const sections = useMemo(
    () => modelSections(models, search, searchable ? recent : []),
    [models, search, searchable, recent],
  );
  const total = sections.reduce((sum, section) => sum + section.models.length, 0);
  // The current model is drawn from the start, however far down it sits.
  const reach = useMemo(() => {
    const at = sections.flatMap((s) => s.models).findIndex((m) => m.id === current);
    return Math.ceil((at + 1) / PAGE) * PAGE;
  }, [sections, current]);
  const [grown, setGrown] = useState({ search, limit: PAGE });
  const limit = Math.max(reach, grown.search === search ? grown.limit : PAGE);
  const grow = () => limit < total && setGrown({ search, limit: limit + PAGE });

  const drawn = firstRows(sections, limit);
  const lastDrawn = drawn.at(-1)?.models.at(-1);

  const searchLabel = t(($) => $.search_among, {
    formatted: new Intl.NumberFormat(i18n.language).format(models.length),
  });

  return (
    <div className="order-last flex h-36 min-h-0 flex-col border-t border-surface-border @[34rem]:order-none @[34rem]:h-auto @[34rem]:border-t-0 @[34rem]:border-r">
      {searchable && (
        <Input
          ref={searchRef}
          data-model-search
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={searchLabel}
          aria-label={tChat(($) => $.model_menu.search)}
          className="mx-2 mt-2 h-8 w-auto shrink-0"
        />
      )}
      <div
        ref={listRef}
        role="group"
        aria-label={t(($) => $.models)}
        className="min-h-0 flex-1 overflow-y-auto p-2"
        onBlur={onBlur}
        onPointerLeave={onPointerLeave}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollHeight - el.scrollTop - el.clientHeight < 200) grow();
        }}
      >
        {status ?? drawn.map((section) => (
          <div key={section.key}>
            {section.heading && (
              <p className="px-2 pt-2 pb-1 text-micro font-medium text-muted-foreground">
                {section.heading.kind === "prefix"
                  ? section.heading.name
                  : section.heading.kind === "recent"
                    ? t(($) => $.recent)
                    : t(($) => $.all)}
              </p>
            )}
            {section.models.map((m) => (
              <button
                key={m.id}
                type="button"
                data-model-row
                data-model={m.id}
                title={m.label}
                aria-current={m.id === current ? "true" : undefined}
                aria-disabled={disabled || undefined}
                onClick={() => !disabled && onPick(m.id)}
                onFocus={() => {
                  onLook(m.id);
                  // Walking down with the keys draws what comes next.
                  if (m === lastDrawn) grow();
                }}
                onPointerMove={(e) => onPointerMoveRow(m.id, e)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-left text-body text-muted-foreground transition-colors duration-100 motion-reduce:transition-none",
                  "hover:bg-surface-hover hover:text-foreground focus-visible:bg-surface-hover focus-visible:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
                  "aria-[current=true]:text-foreground aria-disabled:cursor-default",
                )}
              >
                <ConstructMark model={m.id} />
                <span className="min-w-0 flex-1 truncate">{m.label}</span>
                {m.id === current && <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-brand" />}
              </button>
            ))}
          </div>
        ))}
        {!status && total === 0 && (
          <p className="px-2 py-2 text-caption text-muted-foreground">{tChat(($) => $.model_menu.empty)}</p>
        )}
      </div>
    </div>
  );
}

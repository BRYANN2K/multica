"use client";

import { Search, X } from "@multica/ui/icons";
import { isImeComposing } from "@multica/core/utils";
import { useT } from "../../../i18n";

/** Filters the bots, their threads and their cards, from the column's header. */
export function BotSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useT("chat");
  return (
    <div className="-ml-3 flex h-8 min-w-0 flex-1 items-center gap-2 text-muted-foreground">
      <Search aria-hidden className="size-4 shrink-0" />
      <input
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (isImeComposing(event) || event.key !== "Escape" || !value) return;
          event.stopPropagation();
          onChange("");
        }}
        placeholder={t(($) => $.bots.search)}
        aria-label={t(($) => $.bots.search)}
        className="h-full min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
      />
      {value && (
        <button
          type="button"
          aria-label={t(($) => $.bots.clear_search)}
          onClick={() => onChange("")}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

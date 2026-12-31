"use client";

// Where the column does not fit, the queue is a menu above what is read: the
// changes keep the whole width.

import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Button } from "@multica/ui/components/ui/button";
import { ChevronDown } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../i18n";

export function QueueMenu({
  count,
  current,
  list,
  className,
}: {
  /** What waits now. */
  count: number;
  /** What is read, in a few words. */
  current: string;
  /** The queue itself; closing is called once one of it is chosen. */
  list: (close: () => void) => ReactNode;
  className?: string;
}) {
  const { t } = useT("review");
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("flex min-h-11 shrink-0 items-center border-b px-3 py-1.5", className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button size="sm" variant="outline" className="max-w-full min-w-0" />}>
          <span className="shrink-0">{t(($) => $.queue.label)}</span>
          <span className="shrink-0 tabular-nums text-warning">{count}</span>
          {current ? <span className="min-w-0 truncate font-normal text-muted-foreground">{current}</span> : null}
          <ChevronDown />
        </PopoverTrigger>
        <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] gap-0 overflow-hidden p-0">
          {list(() => setOpen(false))}
        </PopoverContent>
      </Popover>
    </div>
  );
}

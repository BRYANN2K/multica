"use client";

// What the two menus of the Studio top bar share: a popover that arrows walk,
// that a link closes, and whose Escape gives the focus back to its button.
// Up and down go from line to line; left and right reach the actions of one.

import { useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { cn } from "@multica/ui/lib/utils";

export const MENU_FOCUS = "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring";
export const MENU_ROW = cn(
  "flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-body text-foreground hover:bg-surface-hover",
  MENU_FOCUS,
);
/** A line of two: a name over what is said of it. */
export const MENU_ITEM = cn(MENU_ROW, "h-auto min-h-12 py-1.5");
export const MENU_ACTION = cn(
  "flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground",
  MENU_FOCUS,
);
export const MENU_HEADING = "px-2 pt-1.5 pb-1 text-caption text-muted-foreground";
export const MENU_RULE = "mx-1 my-1.5 h-px shrink-0 bg-border";
/**
 * The actions of a line: over its end, out of sight until it is pointed at or
 * the keyboard is on it. A menu opened with the pointer focuses its first line,
 * which alone shows nothing.
 */
export const MENU_ACTIONS =
  "pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 rounded-md bg-popover p-0.5 opacity-0 group-has-[:focus-visible]/line:pointer-events-auto group-has-[:focus-visible]/line:opacity-100 group-hover/line:pointer-events-auto group-hover/line:opacity-100";
export const MENU_LINE = "group/line relative";

const focusables = (root: Element) => [...root.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")];

function onArrows(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey) return;
  const at = event.target as HTMLElement;
  const line = at.closest("[data-menu-line]");
  const across = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (across) {
    if (!line) return;
    const stops = focusables(line);
    event.preventDefault();
    stops[(stops.indexOf(at) + across + stops.length) % stops.length]?.focus();
    return;
  }
  const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
  if (!step) return;
  // One stop per line: its first, which is the line itself.
  const stops = focusables(event.currentTarget).filter((element) => {
    // A switcher of its own opens on the arrows: it is left to Tab.
    if (element.closest("[data-menu-skip]")) return false;
    const of = element.closest("[data-menu-line]");
    return !of || focusables(of)[0] === element;
  });
  if (stops.length === 0) return;
  const from = stops.indexOf(line ? focusables(line)[0]! : at);
  event.preventDefault();
  stops[from === -1 ? 0 : (from + step + stops.length) % stops.length]!.focus();
}

export function StudioMenuShell({
  label,
  trigger,
  triggerClassName,
  align,
  className,
  children,
}: {
  label: string;
  trigger: ReactNode;
  triggerClassName?: string;
  align: "start" | "end";
  className?: string;
  /** `close` is for what opens a dialog and is no link. Mounted only while open. */
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  // A link taken is the menu left, whether or not the address changes.
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("a[href]")) setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={label}
        title={label}
        className={cn(
          "flex h-8 min-w-0 items-center gap-1.5 rounded-md px-2 text-label text-muted-foreground hover:bg-surface-hover hover:text-foreground data-popup-open:bg-surface-hover",
          MENU_FOCUS,
          triggerClassName,
        )}
        style={{ WebkitAppRegion: "no-drag" } as CSSProperties}
      >
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        ref={content}
        // Where one is: the line marked for it, else the first.
        initialFocus={() => content.current?.querySelector<HTMLElement>("[data-menu-start]") ?? true}
        align={align}
        aria-label={label}
        onClick={onClick}
        onKeyDown={onArrows}
        className={cn("max-h-[min(36rem,calc(100vh-5rem))] gap-0 overflow-y-auto p-1", className)}
      >
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

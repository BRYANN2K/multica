"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { cn } from "@multica/ui/lib/utils";
import { X } from "@multica/ui/icons";
import { useT } from "../i18n";

/** Where a panel lying over the map sits: the side that leaves its step in view. */
export type PanelSide = "left" | "right" | "bottom";

const OVER: Record<PanelSide, string> = {
  right: "absolute inset-y-0 right-0 w-90 max-w-full border-l",
  left: "absolute inset-y-0 left-0 w-90 max-w-full border-r",
  bottom: "absolute inset-x-0 bottom-0 h-3/5 border-t",
};

/**
 * The column beside the map, or lying over it so the map never moves. Escape
 * closes it and focus goes back to what opened it.
 */
export function SidePanel({
  label,
  overlay,
  side = "right",
  onClose,
  header,
  children,
}: {
  label: string;
  overlay: boolean;
  side?: PanelSide;
  onClose: () => void;
  header: ReactNode;
  children: ReactNode;
}) {
  const { t } = useT("factory");
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const node = panel.current;
    node?.focus({ preventScroll: true });
    return () => {
      // Only when focus is still inside: a click elsewhere keeps its place.
      if (node?.contains(document.activeElement) || document.activeElement === document.body) opener?.focus?.({ preventScroll: true });
    };
  }, []);
  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={label}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.stopPropagation();
        onClose();
      }}
      className={cn(
        "flex min-h-0 flex-col border-surface-border",
        // Over the map it must hide it: the window's ground is see-through.
        overlay ? cn("z-30 bg-popover shadow-surface", OVER[side]) : "w-90 shrink-0 border-l bg-background",
      )}
    >
      <header className="flex shrink-0 items-start gap-3 px-5 pt-4 pb-2">
        <div className="min-w-0 flex-1">{header}</div>
        <IconButton variant="ghost" size="icon-sm" label={t(($) => $.sheet.close)} onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      </header>
      {children}
    </aside>
  );
}

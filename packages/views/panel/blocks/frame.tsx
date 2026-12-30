"use client";

import { createContext, useContext, useLayoutEffect, type ComponentType, type ReactNode } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { PanelBlock } from "@multica/core/panel";
import { useUIReducedMotion } from "@multica/ui/lib/reduced-motion";
import { cn } from "@multica/ui/lib/utils";

/** What the grid or the catalog tells the card around a block. */
export interface BlockSlot {
  /** In the catalog: a live picture, nothing to press. */
  preview: boolean;
  /** Says the block drew something; a block with nothing true to say never does. */
  shown: (id: string, visible: boolean) => void;
  /** Controls of the card, drawn over its top right corner. */
  controls?: ReactNode;
  pinned: boolean;
  /** Name of the drag handle, e.g. "Move Machines". */
  moveLabel: (title: string) => string;
}

const Context = createContext<BlockSlot | null>(null);
export const BlockSlotProvider = Context.Provider;

export interface BlockProps {
  block: PanelBlock;
}
export type BlockComponent = ComponentType<BlockProps>;

interface FrameProps {
  block: PanelBlock;
  title?: string;
  icon?: ComponentType<{ className?: string }>;
  /** Beside the title. */
  aside?: ReactNode;
  children: ReactNode;
}

/** The card of a block. Its title is the handle that drags it, by pointer or keyboard. */
export function BlockFrame({ block, title, icon: Icon, aside, children }: FrameProps) {
  const slot = useContext(Context);
  const preview = slot?.preview ?? false;
  const reduced = useUIReducedMotion();
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: block.id,
    disabled: preview,
  });
  const shown = slot?.shown;
  useLayoutEffect(() => {
    shown?.(block.id, true);
    return () => shown?.(block.id, false);
  }, [shown, block.id]);

  const heading = typeof block.config?.title === "string" ? block.config.title : title;
  const handle = !preview && !!slot;
  return (
    <section
      ref={setNodeRef}
      data-block={block.type}
      aria-label={heading}
      style={{ transform: CSS.Translate.toString(transform), transition: reduced ? undefined : transition }}
      className={cn(
        "group/block relative min-w-0",
        !preview && "rounded-xl bg-surface px-3 py-2 ring-1 ring-surface-border shadow-surface",
        block.size === "full" ? "basis-full" : "grow basis-[calc(50%-4px)]",
        slot?.pinned && "ring-brand/55",
        isDragging && "z-10 shadow-floating",
      )}
    >
      {heading !== undefined && (
        <h3 className="mb-1.5 flex min-w-0 items-center gap-2 text-caption font-medium text-muted-foreground">
          {handle ? (
            <button
              type="button"
              ref={setActivatorNodeRef}
              {...attributes}
              {...listeners}
              aria-label={slot.moveLabel(heading)}
              className="flex min-w-0 flex-1 cursor-grab touch-none items-center gap-2 rounded-xs text-left select-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
            >
              {Icon && <Icon className="size-3.5 shrink-0" />}
              <span className="truncate">{heading}</span>
            </button>
          ) : (
            <span className="flex min-w-0 flex-1 items-center gap-2">
              {Icon && <Icon className="size-3.5 shrink-0" />}
              <span className="truncate">{heading}</span>
            </span>
          )}
          {aside}
        </h3>
      )}
      {/* A block without a title is dragged by its body. */}
      {heading === undefined && handle ? (
        <div ref={setActivatorNodeRef} {...listeners} className="touch-none">
          {children}
        </div>
      ) : (
        children
      )}
      {!preview && slot?.controls}
    </section>
  );
}

/** One line of a block: 22px, like every list in the panel. */
export const ROW = "flex min-h-6 min-w-0 items-center gap-2 text-caption";
export const ROW_BUTTON = `${ROW} w-full rounded-xs text-left transition-colors duration-100 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring`;

/** Label and value on a line, the bar under them: it reads the same in a half block. */
export function Meter({ label, percent, value, tone }: { label: string; percent: number; value: string; tone?: "warning" | "critical" }) {
  return (
    <div className="min-w-0 py-1 text-caption">
      <div className="flex min-w-0 gap-2">
        <span className="min-w-0 flex-1 truncate" title={label}>
          {label}
        </span>
        <span className="shrink-0 text-muted-foreground tabular-nums">{value}</span>
      </div>
      <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} aria-valuetext={value} className="mt-1 block h-1 overflow-hidden rounded-full bg-muted">
        <span
          className={cn("block h-full w-full origin-left", tone === "critical" ? "bg-destructive" : tone === "warning" ? "bg-warning" : "bg-brand")}
          style={{ transform: `scaleX(${Math.max(0, Math.min(100, percent)) / 100})` }}
        />
      </span>
    </div>
  );
}

export function StateDot({ tone }: { tone: "success" | "warning" | "destructive" | "muted" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        tone === "success" ? "bg-success" : tone === "warning" ? "bg-warning" : tone === "destructive" ? "bg-destructive" : "bg-muted-foreground/50",
      )}
    />
  );
}

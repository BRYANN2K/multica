import { useRef, type PointerEvent } from "react";
import { cn } from "@multica/ui/lib/utils";

/** Drags the width of the pane it is placed in. Double-click restores it. */
export function ResizeHandle({
  label,
  edge,
  width,
  min,
  max,
  initial,
  onResize,
}: {
  label: string;
  /** The side of the pane the handle sits on. */
  edge: "left" | "right";
  width: number;
  min: number;
  max: number;
  initial: number;
  onResize: (width: number) => void;
}) {
  const start = useRef<{ x: number; width: number } | null>(null);
  const direction = edge === "right" ? 1 : -1;
  const clamp = (next: number) => Math.round(Math.min(max, Math.max(min, next)));
  const end = () => {
    start.current = null;
    delete document.documentElement.dataset.resizing;
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, width };
        document.documentElement.dataset.resizing = "col";
      }}
      onPointerMove={(event) => {
        if (start.current) onResize(clamp(start.current.width + direction * (event.clientX - start.current.x)));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onResize(initial)}
      onKeyDown={(event) => {
        const step = event.key === "ArrowRight" ? 16 : event.key === "ArrowLeft" ? -16 : 0;
        if (!step) return;
        event.preventDefault();
        onResize(clamp(width + direction * step));
      }}
      className={cn(
        "absolute inset-y-0 z-20 w-2 cursor-col-resize outline-none",
        "after:absolute after:inset-y-0 after:left-1/2 after:w-px after:bg-transparent after:transition-colors after:duration-150 after:ease-ui-out",
        "hover:after:bg-brand focus-visible:after:bg-brand active:after:bg-brand",
        edge === "right" ? "-right-1" : "-left-1",
      )}
    />
  );
}

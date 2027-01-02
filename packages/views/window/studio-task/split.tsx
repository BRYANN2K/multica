"use client";

/**
 * The chat at the left and the view at the right, in three positions: side by
 * side, the chat alone, the view alone. The line between them moves with the
 * pointer and the arrows; taken to one edge it folds that side. Both sides stay
 * mounted whatever is shown, so nothing typed or open is lost.
 */
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { StudioSide } from "@multica/core/window";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";

const CHAT_MIN = 300;
const VIEW_MIN = 360;
/** Let go this close to an edge, the side there folds. */
const VIEW_EDGE = 240;
const CHAT_EDGE = 180;
const STEP = 24;

export interface TaskSplitProps {
  side: StudioSide;
  onSide: (side: StudioSide) => void;
  /** The chat's width; absent, the usual one. */
  width: number | undefined;
  onWidth: (width: number | undefined) => void;
  chat: ReactNode;
  view: ReactNode;
}

export function TaskSplit({ side, onSide, width, onWidth, chat, view }: TaskSplitProps) {
  const { t } = useT("window");
  const box = useRef<HTMLDivElement>(null);
  const chatBox = useRef<HTMLDivElement>(null);
  /** The width under the pointer while the line is dragged. */
  const [dragged, setDragged] = useState<number | null>(null);
  const shown = dragged ?? width;
  const clamp = (next: number) => Math.round(Math.max(CHAT_MIN, Math.min(next, (box.current?.clientWidth ?? next + VIEW_MIN) - VIEW_MIN)));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const line = event.currentTarget;
    line.setPointerCapture?.(event.pointerId);
    const left = box.current?.getBoundingClientRect().left ?? 0;
    let at: number | null = null;
    const move = (moved: globalThis.PointerEvent) => {
      at = moved.clientX - left;
      setDragged(clamp(at));
    };
    const up = () => {
      line.removeEventListener("pointermove", move);
      line.removeEventListener("pointerup", up);
      line.removeEventListener("pointercancel", up);
      setDragged(null);
      if (at === null) return;
      const full = box.current?.clientWidth ?? 0;
      if (full && at > full - VIEW_EDGE) onSide("chat");
      else if (at < CHAT_EDGE) onSide("view");
      else onWidth(clamp(at));
    };
    line.addEventListener("pointermove", move);
    line.addEventListener("pointerup", up);
    line.addEventListener("pointercancel", up);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const by = event.key === "ArrowRight" ? STEP : event.key === "ArrowLeft" ? -STEP : 0;
    if (!by) return;
    event.preventDefault();
    onWidth(clamp((chatBox.current?.offsetWidth ?? CHAT_MIN) + by));
  };

  const split = side === "split";
  return (
    <div
      ref={box}
      data-slot="task-split"
      data-side={side}
      className={cn("flex min-h-0 min-w-0 flex-1", dragged !== null && "cursor-col-resize select-none")}
      style={shown ? ({ "--chat-width": `${shown}px` } as CSSProperties) : undefined}
    >
      <div
        ref={chatBox}
        data-slot="task-split-chat"
        className={cn(
          "min-h-0 min-w-0 flex-col",
          side === "view" ? "hidden" : "flex",
          side === "chat"
            ? "flex-1"
            : "w-[clamp(300px,var(--chat-width,min(412px,36%)),calc(100%-360px))] shrink-0 border-r border-border",
        )}
      >
        {chat}
      </div>
      {split && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t(($) => $.task.chat_width)}
          aria-valuenow={shown}
          aria-valuemin={CHAT_MIN}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onDoubleClick={() => onWidth(undefined)}
          onKeyDown={onKeyDown}
          className="relative z-10 -mr-1 -ml-1 w-2 shrink-0 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-1 after:w-px hover:after:bg-brand focus-visible:after:w-0.5 focus-visible:after:bg-ring"
        />
      )}
      <div
        data-slot="task-split-view"
        inert={side === "chat"}
        className={cn("relative min-h-0 min-w-0 flex-1 flex-col", side === "chat" ? "hidden" : "flex")}
      >
        {view}
      </div>
    </div>
  );
}

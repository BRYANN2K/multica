"use client";

// Drag of one block of the side list (an agent, a project). The rows stay put
// and a line shows where the dragged one lands.

import type { ReactNode } from "react";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, useSortable } from "@dnd-kit/sortable";
import { cn } from "@multica/ui/lib/utils";
import { useDragClickGuard } from "../layout/use-drag-click-guard";

export function SideDrag({
  ids,
  onDrag,
  onMove,
  children,
}: {
  ids: string[];
  /** The one being dragged, so a virtual list keeps its row mounted. */
  onDrag?: (id: string | null) => void;
  onMove: (id: string, over: string) => void;
  children: ReactNode;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const { arm, release } = useDragClickGuard();
  const end = () => {
    release();
    document.documentElement.removeAttribute("data-dnd-dragging");
    onDrag?.(null);
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={({ active }) => {
        arm();
        document.documentElement.setAttribute("data-dnd-dragging", "true");
        onDrag?.(String(active.id));
      }}
      onDragEnd={({ active, over }: DragEndEvent) => {
        end();
        if (over) onMove(String(active.id), String(over.id));
      }}
      onDragCancel={end}
    >
      <SortableContext items={ids} strategy={() => null}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

/** What a draggable block spreads on its outer element, and the line it draws. */
export function useSideSortable(id: string, movable: boolean) {
  const { setNodeRef, listeners, isDragging, isOver, activeIndex, index } = useSortable({ id, disabled: !movable });
  return {
    props: { ref: setNodeRef, ...(movable ? listeners : undefined) },
    isDragging,
    line: isOver && !isDragging && (
      <span
        aria-hidden
        className={cn("pointer-events-none absolute inset-x-2 h-0.5 rounded-full bg-primary", activeIndex > index ? "top-0" : "bottom-0")}
      />
    ),
  };
}

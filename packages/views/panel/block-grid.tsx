"use client";

import { useCallback, useMemo, useState } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type Announcements, type DragEndEvent, type UniqueIdentifier } from "@dnd-kit/core";
import { rectSortingStrategy, SortableContext, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useIsFetching } from "@tanstack/react-query";
import type { PanelBlock } from "@multica/core/panel";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { ArrowDown, ArrowUp, Columns2, MoreHorizontal, Pin, PinOff, Square, X } from "@multica/ui/icons";
import { toast } from "sonner";
import { useT } from "../i18n";
import { isBlockType } from "./block-types";
import { BlockSlotProvider, type BlockSlot } from "./blocks/frame";
import { BLOCKS } from "./blocks/registry";
import { UnknownBlock } from "./blocks/unknown";
import { isPinned, moveBlock, removeBlock, resizeBlock, togglePin } from "./view-model";

interface GridProps {
  blocks: PanelBlock[];
  onChange: (blocks: PanelBlock[]) => void;
  /** Block types not drawn here, because the page already says them. They stay in the view. */
  hidden?: ReadonlySet<string>;
}

/** The blocks of a view, two half ones to a line, one alone taking it whole. Every change to it is a new list of blocks. */
export function BlockGrid({ blocks, onChange, hidden }: GridProps) {
  const { t } = useT("panel");
  const fetching = useIsFetching() > 0;
  // Which blocks drew something: the others take no place and are not announced.
  const [visible, setVisible] = useState<ReadonlySet<string>>(new Set());
  const shown = useCallback((id: string, is: boolean) => {
    setVisible((all) => {
      if (all.has(id) === is) return all;
      const next = new Set(all);
      if (is) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);
  const ids = useMemo(() => blocks.filter((b) => visible.has(b.id)).map((b) => b.id), [blocks, visible]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const nameOf = (id: UniqueIdentifier) => {
    const block = blocks.find((b) => b.id === id);
    if (!block) return "";
    if (typeof block.config?.title === "string") return block.config.title;
    return isBlockType(block.type) ? t(($) => $.block[block.type as keyof typeof BLOCKS]) : block.type;
  };
  const place = (id: UniqueIdentifier) => ({ position: ids.indexOf(String(id)) + 1, total: ids.length });
  const announcements: Announcements = {
    onDragStart: ({ active }) => t(($) => $.drag.picked, { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) => (over ? t(($) => $.drag.over, { name: nameOf(active.id), ...place(over.id) }) : undefined),
    onDragEnd: ({ active, over }) => (over ? t(($) => $.drag.dropped, { name: nameOf(active.id), ...place(over.id) }) : undefined),
    onDragCancel: ({ active }) => t(($) => $.drag.cancelled, { name: nameOf(active.id) }),
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || over.id === active.id) return;
    const to = blocks.findIndex((b) => b.id === over.id);
    if (to >= 0) onChange(moveBlock(blocks, String(active.id), to));
  };
  /** One step among the blocks on screen, hidden ones skipped. */
  const step = (id: string, by: -1 | 1) => {
    const other = ids[ids.indexOf(id) + by];
    if (other) onChange(moveBlock(blocks, id, blocks.findIndex((b) => b.id === other)));
  };
  const remove = (id: string) => {
    onChange(removeBlock(blocks, id));
    toast(t(($) => $.edit.removed), { action: { label: t(($) => $.edit.undo), onClick: () => onChange(blocks) } });
  };

  const controls = (block: PanelBlock) => {
    const pinned = isPinned(block);
    const index = ids.indexOf(block.id);
    const name = nameOf(block.id);
    return (
      <div className="pointer-events-none absolute top-1 right-1 flex rounded-md bg-popover opacity-0 shadow-surface ring-1 ring-surface-border transition-opacity duration-150 group-hover/block:pointer-events-auto group-hover/block:opacity-100 group-focus-within/block:pointer-events-auto group-focus-within/block:opacity-100 has-data-popup-open:pointer-events-auto has-data-popup-open:opacity-100 motion-reduce:transition-none">
        <IconButton size="icon-xs" label={pinned ? t(($) => $.edit.unpin, { name }) : t(($) => $.edit.pin, { name })} aria-pressed={pinned} onClick={() => onChange(togglePin(blocks, block.id))}>
          {pinned ? <PinOff /> : <Pin />}
        </IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger render={<IconButton size="icon-xs" label={t(($) => $.edit.menu, { name })} />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={index <= 0} onClick={() => step(block.id, -1)}>
              <ArrowUp />
              {t(($) => $.edit.up)}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={index === ids.length - 1} onClick={() => step(block.id, 1)}>
              <ArrowDown />
              {t(($) => $.edit.down)}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onChange(resizeBlock(blocks, block.id, block.size === "half" ? "full" : "half"))}>
              {block.size === "half" ? <Square /> : <Columns2 />}
              {block.size === "half" ? t(($) => $.edit.full) : t(($) => $.edit.half)}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => remove(block.id)}>
              <X />
              {t(($) => $.edit.remove)}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <IconButton size="icon-xs" label={t(($) => $.edit.remove_named, { name })} onClick={() => remove(block.id)}>
          <X />
        </IconButton>
      </div>
    );
  };

  const slot = (block: PanelBlock): BlockSlot => ({
    preview: false,
    shown,
    pinned: isPinned(block),
    moveLabel: (title) => t(($) => $.edit.move, { name: title }),
    controls: controls(block),
  });

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={onDragEnd}
      accessibility={{ announcements, screenReaderInstructions: { draggable: t(($) => $.drag.instructions) } }}
    >
      <SortableContext items={ids} strategy={rectSortingStrategy}>
        <div className="peer flex flex-wrap items-stretch gap-2">
          {blocks.map((block) => {
            if (hidden?.has(block.type)) return null;
            const Block = isBlockType(block.type) ? BLOCKS[block.type].component : UnknownBlock;
            return (
              <BlockSlotProvider key={block.id} value={slot(block)}>
                <Block block={block} />
              </BlockSlotProvider>
            );
          })}
        </div>
        {fetching ? (
          // While the blocks are still reading, their places are held instead of a blank column.
          <div aria-hidden data-testid="panel-blocks-loading" className="hidden flex-col gap-2 peer-empty:flex">
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : (
          <p className="hidden py-6 text-center text-caption text-muted-foreground peer-empty:block">{t(($) => $.empty)}</p>
        )}
      </SortableContext>
    </DndContext>
  );
}

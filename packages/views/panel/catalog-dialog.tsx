"use client";

import { useCallback, useState } from "react";
import type { PanelBlock } from "@multica/core/panel";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { Plus } from "@multica/ui/icons";
import { useT } from "../i18n";
import { BLOCK_GROUPS, BLOCK_TYPES, type BlockType } from "./block-types";
import { BlockSlotProvider } from "./blocks/frame";
import { BLOCKS } from "./blocks/registry";
import { VIEW_LIMITS } from "./view-model";

/** A block as it would look now, when the app has something for it. */
function Preview({ type }: { type: BlockType }) {
  const { t } = useT("panel");
  const [drawn, setDrawn] = useState(false);
  const shown = useCallback((_id: string, is: boolean) => setDrawn(is), []);
  const Block = BLOCKS[type].component;
  return (
    <>
      <div inert className="pointer-events-none mt-2 max-h-40 overflow-hidden">
        <BlockSlotProvider value={{ preview: true, shown, pinned: false, moveLabel: (title) => title }}>
          <Block block={{ id: `preview-${type}`, type, size: "half" }} />
        </BlockSlotProvider>
      </div>
      {!drawn && <p className="text-caption text-muted-foreground">{t(($) => $.catalog.nothing)}</p>}
    </>
  );
}

interface CatalogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  blocks: readonly PanelBlock[];
  agent: string | null;
  onAdd: (type: BlockType) => void;
  /** A block an agent writes is asked for, not added empty. */
  onRequest: (label: string) => void;
  onNewView: () => void;
  /** Types the page around already shows. */
  hidden?: ReadonlySet<string>;
}

export function CatalogDialog({ open, onOpenChange, blocks, agent, onAdd, onRequest, onNewView, hidden }: CatalogProps) {
  const { t } = useT("panel");
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLocaleLowerCase();
  const found = BLOCK_TYPES.filter((type) => !hidden?.has(type) && `${t(($) => $.block[type])} ${t(($) => $.about[type])}`.toLocaleLowerCase().includes(wanted));
  const used = new Set(blocks.map((block) => block.type));
  const full = blocks.length >= VIEW_LIMITS.blocks;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[80%] flex-col gap-3 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t(($) => $.catalog.title)}</DialogTitle>
          <DialogDescription>{t(($) => $.catalog.description)}</DialogDescription>
          {full && <p className="text-caption text-warning">{t(($) => $.catalog.full, { max: VIEW_LIMITS.blocks })}</p>}
        </DialogHeader>
        <div className="flex gap-2">
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t(($) => $.catalog.search)} aria-label={t(($) => $.catalog.search)} />
          <Button variant="outline" onClick={onNewView}>
            <Plus />
            {t(($) => $.catalog.new_view)}
          </Button>
        </div>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {found.length === 0 && <p className="py-6 text-center text-caption text-muted-foreground">{t(($) => $.catalog.none)}</p>}
          {BLOCK_GROUPS.map((group) => {
            const types = found.filter((type) => BLOCKS[type].group === group);
            if (types.length === 0) return null;
            return (
              <section key={group} className="mb-4">
                <h3 className="mb-2 text-caption font-medium text-muted-foreground">{t(($) => $.catalog.group[group])}</h3>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {types.map((type) => {
                    const free = group === "free";
                    const label = t(($) => $.block[type]);
                    const Icon = BLOCKS[type].icon;
                    return (
                      <li key={type} className="flex min-w-0 flex-col rounded-xl p-3 ring-1 ring-surface-border">
                        <div className="flex min-w-0 items-start gap-2">
                          <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-label font-medium">{label}</p>
                            <p className="text-caption text-muted-foreground">{t(($) => $.about[type])}</p>
                          </div>
                          {free ? (
                            agent && (
                              <Button size="xs" variant="outline" aria-label={t(($) => $.catalog.ask_named, { agent, name: label })} onClick={() => onRequest(label)}>
                                {t(($) => $.catalog.ask)}
                              </Button>
                            )
                          ) : (
                            <Button size="xs" variant="outline" disabled={full || used.has(type)} aria-label={t(($) => $.catalog.add_named, { name: label })} onClick={() => onAdd(type)}>
                              {used.has(type) ? t(($) => $.catalog.added) : t(($) => $.catalog.add)}
                            </Button>
                          )}
                        </div>
                        {!free && <Preview type={type} />}
                        {free && <p className="mt-2 text-caption text-muted-foreground">{t(($) => $.catalog.written)}</p>}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

import { useRef, useState } from "react";
import { usePanelStore, usePanelViewMutations, type PanelBlock, type PanelView, type PanelViewPatch } from "@multica/core/panel";
import { toast } from "sonner";
import { useT } from "../i18n";
import { blocksOf, type PanelTab } from "./view-model";

/**
 * Writes what the person does to a tab. A usual view nobody arranged has no
 * record yet: the first change creates it, the next ones wait for it. The new
 * order shows at once and holds until the save settles.
 */
export function useViewEdits(tab: PanelTab, title: string) {
  const { t } = useT("panel");
  const { create, change, remove, undo } = usePanelViewMutations();
  const see = usePanelStore((s) => s.see);
  const [draft, setDraft] = useState<{ key: string; blocks: PanelBlock[] } | null>(null);
  const pending = useRef<{ key: string; last: Promise<PanelView | null> } | null>(null);
  const failed = (error: Error) => {
    toast.error(t(($) => $.edit.failed), { description: error.message });
  };
  const key = `${tab.key}:${tab.slot}:${tab.view?.place_id ?? ""}`;
  const blocks = draft?.key === key ? draft.blocks : blocksOf(tab);

  const write = (patch: PanelViewPatch) => {
    const { view, slot } = tab;
    const before = pending.current?.key === key ? pending.current.last : null;
    let last: Promise<PanelView | null>;
    if (view) {
      last = change.mutateAsync({ id: view.id, patch });
    } else if (before) {
      last = before.then((made) => (made ? change.mutateAsync({ id: made.id, patch }) : null));
    } else if (slot) {
      last = create.mutateAsync({ title, slot, place_kind: slot, place_id: null, kind: "blocks", blocks, ...patch });
    } else return;
    if (patch.blocks) setDraft({ key, blocks: patch.blocks });
    pending.current = { key, last };
    last.catch(failed).finally(() => {
      if (pending.current?.last !== last) return;
      pending.current = null;
      setDraft(null);
    });
  };

  return {
    blocks,
    write,
    writeBlocks: (next: PanelBlock[]) => write({ blocks: next }),
    remove: (view: PanelView) => remove.mutateAsync(view.id).catch(failed),
    // What comes back was asked for by the person: it is not announced to them.
    undo: (view: PanelView) => undo.mutateAsync(view.id).then((kept) => kept && see(kept.id, kept.revision), failed),
  };
}

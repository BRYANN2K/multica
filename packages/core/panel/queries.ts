import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { useWorkspaceId } from "../hooks";
import type { PanelView, PanelViewInput, PanelViewPatch } from "./types";

export const panelKeys = {
  all: (wsId: string) => ["panel-views", wsId] as const,
};

/** Every view of the person in this workspace. The server says when one changes. */
export function panelViewsOptions(wsId: string) {
  return queryOptions({
    queryKey: panelKeys.all(wsId),
    queryFn: () => api.listPanelViews(),
    enabled: !!wsId,
    staleTime: Infinity,
  });
}

/** Create, change, undo and remove a view. Each answers with what the server kept. */
export function usePanelViewMutations() {
  const qc = useQueryClient();
  const key = panelKeys.all(useWorkspaceId());
  const keep = (saved: PanelView | null) => {
    if (saved) qc.setQueryData<PanelView[]>(key, (old = []) => [...old.filter(({ id }) => id !== saved.id), saved]);
  };
  const drop = (id: string) => qc.setQueryData<PanelView[]>(key, (old = []) => old.filter((view) => view.id !== id));
  const onSettled = () => void qc.invalidateQueries({ queryKey: key });
  return {
    create: useMutation({ mutationFn: (input: PanelViewInput) => api.createPanelView(input), onSuccess: keep, onSettled }),
    change: useMutation({
      mutationFn: ({ id, patch }: { id: string; patch: PanelViewPatch }) => api.changePanelView(id, patch),
      // A block that moved stays where it was dropped while the server answers.
      onMutate: ({ id, patch }) => {
        const before = qc.getQueryData<PanelView[]>(key);
        qc.setQueryData<PanelView[]>(key, (old = []) => old.map((view) => (view.id === id ? { ...view, ...patch } : view)));
        return before;
      },
      onError: (_error, _input, before) => before && qc.setQueryData(key, before),
      onSuccess: keep,
      onSettled,
    }),
    /** Back to the change before. The first one undone, the view is gone: null. */
    undo: useMutation({
      mutationFn: (id: string) => api.undoPanelView(id),
      onSuccess: (saved, id) => (saved ? keep(saved) : drop(id)),
      onSettled,
    }),
    remove: useMutation({ mutationFn: (id: string) => api.deletePanelView(id), onSuccess: (_done, id) => drop(id), onSettled }),
  };
}

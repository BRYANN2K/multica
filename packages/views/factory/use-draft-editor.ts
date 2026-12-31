"use client";

/**
 * The draft of one workflow while it is edited: undo and redo, a local copy on
 * every change, a server draft a moment later, and what happened elsewhere in
 * the meantime (a publish, or another person's draft).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { useDiscardFactoryDraft, useSaveFactoryDraft } from "@multica/core/factory/mutations";
import { factoryDraftKey, useFactoryUiStore } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import type { FactoryWorkflow } from "@multica/core/types";
import { changes, documentOf, draftOf, push, redo, startHistory, undo, type Draft, type History } from "./draft";

export type SaveState = "idle" | "saving" | "saved" | "local" | "failed";
export type Conflict = { kind: "published" } | { kind: "draft"; userId: string; draft: Draft } | null;

const SERVER_DELAY = 800;

/** A draft as the server keeps it: it cannot hold statuses that do not exist yet. */
const storable = (draft: Draft) => !draft.status_edits && draft.steps.every((s) => !s.new_status);

export function useDraftEditor({
  workflow,
  seed,
  storageId,
  canEdit,
}: {
  workflow: FactoryWorkflow | null;
  /** What a new factory starts from. */
  seed: Draft;
  /** The workflow id, or a name for the kind of new factory. */
  storageId: string | null;
  canEdit: boolean;
}) {
  const wsId = useWorkspaceId();
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const key = factoryDraftKey(wsId, storageId);
  const setLocal = useFactoryUiStore((s) => s.setDraft);
  const save = useSaveFactoryDraft();
  const discard = useDiscardFactoryDraft();

  const published = useMemo(() => (workflow ? draftOf(workflow) : seed), [workflow?.updated_at, workflow?.id, seed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Read once: what this device or the server had when editing started.
  const [start] = useState(() => {
    const local = useFactoryUiStore.getState().drafts[key];
    const server = workflow?.draft ? draftOf(workflow.draft) : null;
    const mine = canEdit ? local : undefined;
    const present = mine ? (mine.draft as Draft) : (server ?? published);
    // With a copy kept here, a server draft saved since is news; without one,
    // the server draft is what is being opened.
    const seen = mine ? mine.changed : (workflow?.draft?.updated_at ?? "");
    return { present, seen, base: mine?.base ?? workflow?.updated_at ?? "", restored: !!mine || !!server };
  });

  const [history, setHistory] = useState<History>(() => startHistory(start.present));
  const [base, setBase] = useState(start.base);
  const [saveState, setSaveState] = useState<SaveState>(start.restored ? "saved" : "idle");
  const draft = history.present;
  const changeList = useMemo(() => changes(published, draft), [published, draft]);
  const dirty = changeList.length > 0;

  // The person's own edits; loading a draft is not one.
  const touched = useRef(false);
  const serverUnsupported = useRef(false);
  /** Server drafts this editor wrote or has seen, so they do not read as a conflict. */
  const seenDraft = useRef(start.seen);
  /** Set while publishing, so no late save brings the draft back. */
  const held = useRef(false);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);

  const edit = useCallback((next: Draft | ((now: Draft) => Draft), tag: string | null = null) => {
    setHistory((h) => {
      const after = push(h, typeof next === "function" ? next(h.present) : next, tag);
      // A field that only reports what it was given is not an edit: it must
      // not turn someone else's draft into this person's.
      if (after !== h) touched.current = true;
      return after;
    });
  }, []);
  const stepBack = useCallback(() => {
    touched.current = true;
    setHistory(undo);
  }, []);
  const stepForward = useCallback(() => {
    touched.current = true;
    setHistory(redo);
  }, []);

  // A publish elsewhere, with nothing of our own on top: simply follow it.
  useEffect(() => {
    const stamp = workflow?.updated_at ?? "";
    if (stamp === base || touched.current || dirty) return;
    setHistory(startHistory(published));
    setBase(stamp);
  }, [workflow?.updated_at, base, dirty, published]);

  /** What happened to a saved workflow that this draft does not know about. */
  const conflictIn = useCallback(
    (current: FactoryWorkflow): Conflict => {
      if (base && current.updated_at !== base && dirty) return { kind: "published" };
      const other = current.draft;
      if (other && other.updated_by && other.updated_by !== me && Date.parse(other.updated_at) > (Date.parse(seenDraft.current) || 0)) {
        const theirs = draftOf(other);
        if (changes(theirs, draft).length > 0) return { kind: "draft", userId: other.updated_by, draft: theirs };
      }
      return null;
    },
    [base, dirty, me, draft],
  );
  // `seen` moves with a choice between two drafts, which also changes `draft` or `base`.
  const conflict: Conflict = useMemo(() => (workflow && canEdit ? conflictIn(workflow) : null), [workflow, canEdit, conflictIn]);
  const blocked = conflict !== null;

  const workflowId = workflow?.id;
  const saveServer = save.mutate;
  const dropServer = discard.mutate;
  const hasServerDraft = useRef(!!workflow?.draft);

  useEffect(() => {
    if (!touched.current || !canEdit || held.current) return;
    if (!dirty) {
      setLocal(key, null);
      setSaveState("idle");
      if (!blocked && workflowId && hasServerDraft.current) {
        hasServerDraft.current = false;
        dropServer({ workflowId });
      }
      return;
    }
    setLocal(key, { draft, base, changed: new Date().toISOString() });
    // While someone else's work is in question, nothing is written over it.
    if (!workflowId || blocked || serverUnsupported.current || !storable(draft)) {
      setSaveState("local");
      return;
    }
    setSaveState("saving");
    pending.current = setTimeout(() => {
      hasServerDraft.current = true;
      saveServer(
        { workflowId, ...documentOf(draft) },
        {
          onSuccess: () => setSaveState("saved"),
          onError: (error) => {
            const missing = error instanceof ApiError && (error.status === 404 || error.status === 405);
            if (missing) serverUnsupported.current = true;
            setSaveState(missing ? "local" : "failed");
          },
        },
      );
    }, SERVER_DELAY);
    return () => clearTimeout(pending.current);
  }, [draft, dirty, blocked, canEdit, key, base, workflowId, setLocal, saveServer, dropServer]);

  /** Stops the autosave while publishing; `false` lets it run again. */
  const hold = useCallback((on: boolean) => {
    held.current = on;
    if (on) clearTimeout(pending.current);
  }, []);

  const takeTheirs = useCallback(() => {
    if (!workflow) return;
    const theirs = conflict?.kind === "draft" ? conflict.draft : null;
    seenDraft.current = workflow.draft?.updated_at ?? "";
    touched.current = false;
    hasServerDraft.current = !!theirs;
    setLocal(key, null);
    setHistory((h) => push(h, theirs ?? published));
    setBase(workflow.updated_at);
    setSaveState(theirs ? "saved" : "idle");
  }, [workflow, conflict, published, setLocal, key]);

  const keepMine = useCallback(() => {
    if (!workflow) return;
    seenDraft.current = workflow.draft?.updated_at ?? "";
    touched.current = true;
    setBase(workflow.updated_at);
    // A new object, so the draft is written again over theirs.
    setHistory((h) => ({ ...h, present: { ...h.present } }));
  }, [workflow]);

  /** Forgets the draft, here and on the server. */
  const reset = useCallback(async () => {
    touched.current = false;
    setLocal(key, null);
    setHistory(startHistory(published));
    setBase(workflow?.updated_at ?? "");
    setSaveState("idle");
    if (workflowId && hasServerDraft.current) {
      hasServerDraft.current = false;
      await discard.mutateAsync({ workflowId }).catch(() => undefined);
    }
  }, [setLocal, key, published, workflow?.updated_at, workflowId, discard]);

  /** After publishing: nothing is left to keep, and the draft is what was saved. */
  const published_ = useCallback(
    async (saved: FactoryWorkflow) => {
      touched.current = false;
      setLocal(key, null);
      // An answer that could not be read leaves the draft as it was.
      // (A factory just created is opened afresh.)
      if (workflowId && saved?.id) {
        setHistory(startHistory(draftOf(saved)));
        setBase(saved.updated_at);
      }
      setSaveState("idle");
      if (workflowId && hasServerDraft.current) {
        hasServerDraft.current = false;
        await discard.mutateAsync({ workflowId }).catch(() => undefined);
      }
    },
    [setLocal, key, workflowId, discard],
  );

  return {
    draft,
    published,
    changes: changeList,
    dirty,
    edit,
    undo: stepBack,
    redo: stepForward,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    saveState,
    conflict,
    conflictIn,
    hold,
    takeTheirs,
    keepMine,
    reset,
    afterPublish: published_,
  };
}

export type DraftEditor = ReturnType<typeof useDraftEditor>;

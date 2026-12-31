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
import { changes, draftOf, push, redo, startHistory, undo, type Draft, type History } from "./draft";

export type SaveState = "idle" | "saving" | "saved" | "local" | "failed";
export type Conflict = { kind: "published" } | { kind: "draft"; userId: string; draft: Draft } | null;

const SERVER_DELAY = 800;

/** A draft as the server keeps it: it cannot hold edits of existing statuses. */
const storable = (draft: Draft) => !draft.status_edits;

const versionOf = (workflow: FactoryWorkflow | null) => workflow?.version ?? workflow?.updated_at ?? "";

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

  const version = versionOf(workflow);
  const published = useMemo(() => (workflow ? draftOf(workflow) : seed), [version, workflow?.id, seed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Read once: what this device or the server had when editing started.
  const [start] = useState(() => {
    const local = useFactoryUiStore.getState().drafts[key];
    const server = workflow?.draft ? draftOf(workflow.draft) : null;
    const mine = canEdit ? local : undefined;
    const present = mine ? (mine.draft as Draft) : (server ?? published);
    // The server draft this editor starts knowing. Someone else's, hidden behind
    // a local copy, has not been seen: saving over it must ask first.
    const theirs = !!mine && workflow?.draft?.updated_by !== me;
    const seen = theirs ? "" : (workflow?.draft?.updated_at ?? "");
    return { present, base: mine?.base ?? versionOf(workflow), seen, restored: !!mine || !!server };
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
  /** The server refused a save: something newer is there. */
  const [refused, setRefused] = useState(false);
  const writingUntil = useRef(0);

  const edit = useCallback((next: Draft | ((now: Draft) => Draft), tag: string | null = null) => {
    touched.current = true;
    setHistory((h) => push(h, typeof next === "function" ? next(h.present) : next, tag));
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
    if (version === base || touched.current || dirty) return;
    setHistory(startHistory(published));
    setBase(version);
  }, [version, base, dirty, published]);

  const workflowId = workflow?.id;
  const saveServer = save.mutate;
  const dropServer = discard.mutate;
  const hasServerDraft = useRef(!!workflow?.draft);

  useEffect(() => {
    if (!touched.current || !canEdit) return;
    if (!dirty) {
      setLocal(key, null);
      setSaveState("idle");
      if (workflowId && hasServerDraft.current) {
        hasServerDraft.current = false;
        dropServer({ workflowId, stamp: seenDraft });
      }
      return;
    }
    const { status_edits: _, ...stored } = draft;
    setLocal(key, { draft: draft as typeof stored, base, changed: new Date().toISOString() });
    if (!workflowId || serverUnsupported.current || !storable(draft)) {
      setSaveState("local");
      return;
    }
    setSaveState("saving");
    const timer = setTimeout(() => {
      writingUntil.current = Date.now() + 5000;
      hasServerDraft.current = true;
      saveServer(
        { workflowId, stamp: seenDraft, base_version: base, ...stored },
        {
          onSuccess: () => {
            setRefused(false);
            setSaveState("saved");
          },
          onError: (error) => {
            if (error instanceof ApiError && error.status === 409) setRefused(true);
            const missing = error instanceof ApiError && (error.status === 404 || error.status === 405);
            if (missing) serverUnsupported.current = true;
            setSaveState(missing ? "local" : "failed");
          },
        },
      );
    }, SERVER_DELAY);
    return () => clearTimeout(timer);
  }, [draft, dirty, canEdit, key, base, workflowId, setLocal, saveServer, dropServer]);

  const conflict: Conflict = useMemo(() => {
    if (!workflow || !canEdit) return null;
    if (base && versionOf(workflow) !== base && dirty) return { kind: "published" };
    const other = workflow.draft;
    if (other?.updated_by) {
      const theirs = draftOf(other);
      const unseen = other.updated_by !== me && other.updated_at > seenDraft.current && changes(theirs, draft).length > 0;
      if (refused || unseen) return { kind: "draft", userId: other.updated_by, draft: theirs };
    }
    return null;
  }, [workflow, canEdit, base, dirty, me, draft, refused]);

  const takeTheirs = useCallback(() => {
    if (!workflow) return;
    const next = conflict?.kind === "draft" ? conflict.draft : published;
    seenDraft.current = workflow.draft?.updated_at ?? "";
    touched.current = conflict?.kind === "draft";
    if (conflict?.kind === "published") setLocal(key, null);
    setHistory((h) => push(h, next));
    setBase(versionOf(workflow));
    setRefused(false);
    setSaveState("idle");
  }, [workflow, conflict, published, setLocal, key]);

  const keepMine = useCallback(() => {
    if (!workflow) return;
    seenDraft.current = workflow.draft?.updated_at ?? "";
    touched.current = true;
    setBase(versionOf(workflow));
    setRefused(false);
    // A new object, so the draft is written again over theirs.
    setHistory((h) => ({ ...h, present: { ...h.present } }));
  }, [workflow]);

  /** Forgets the draft, here and on the server. */
  const reset = useCallback(async () => {
    touched.current = false;
    setLocal(key, null);
    setHistory(startHistory(published));
    setBase(version);
    setRefused(false);
    setSaveState("idle");
    if (workflowId && hasServerDraft.current) {
      hasServerDraft.current = false;
      await discard.mutateAsync({ workflowId, stamp: seenDraft }).catch(() => undefined);
    }
  }, [setLocal, key, published, version, workflowId, discard]);

  /** After publishing: nothing is left to keep. */
  const published_ = useCallback(async () => {
    touched.current = false;
    setLocal(key, null);
    setSaveState("idle");
    if (workflowId && hasServerDraft.current) {
      hasServerDraft.current = false;
      await discard.mutateAsync({ workflowId, stamp: seenDraft }).catch(() => undefined);
    }
  }, [setLocal, key, workflowId, discard]);

  return {
    /** The workflow version the edits start from. */
    base,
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
    takeTheirs,
    keepMine,
    reset,
    afterPublish: published_,
  };
}

export type DraftEditor = ReturnType<typeof useDraftEditor>;

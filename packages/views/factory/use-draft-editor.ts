"use client";

/**
 * The draft of one workflow while it is edited: undo and redo, a local copy on
 * every change, a server draft a moment later, and what happened elsewhere in
 * the meantime (a publish, or another person's draft).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { useDiscardFactoryDraft, useSaveFactoryDraft } from "@multica/core/factory/mutations";
import { factoryDraftKey, useFactoryUiStore } from "@multica/core/factory-ui";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueWorkflowKeys } from "@multica/core/issue-workflows/queries";
import type { FactoryWorkflow } from "@multica/core/types";
import { changes, documentOf, draftOf, push, redo, startHistory, undo, type Draft, type History } from "./draft";
import { refusalOf } from "./mapping-plan";

export type SaveState = "idle" | "saving" | "saved" | "failed";
/** `userId` is who owns the server draft now; null when there is none. */
export type Conflict = { kind: "published" } | { kind: "draft"; userId: string | null; draft: Draft } | null;

const SERVER_DELAY = 800;

const versionOf = (workflow: FactoryWorkflow | null) => workflow?.version ?? workflow?.updated_at ?? "";

/** Whether a server draft stamped `at` was written after the one stamped `seen`. */
const newer = (at: string, seen: string) => at !== "" && at !== seen && (seen === "" || Date.parse(at) >= Date.parse(seen));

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
  const qc = useQueryClient();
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
    const saved = workflow?.draft;
    const server = saved ? draftOf(saved, published) : null;
    const mine = canEdit ? local : undefined;
    const present = mine ? (mine.draft as Draft) : (server ?? published);
    // Without a copy kept here, the server draft is the one being opened. With
    // one, it is what the copy was made on top of, unless both say the same.
    const same = !!server && !!mine && changes(server, present).length === 0;
    const stamp = !mine || same ? (saved?.updated_at ?? "") : (mine.stamp ?? "");
    // Changes kept here that the server does not have yet are still to be sent.
    const unsent = !!mine && !same && changes(published, present).length > 0;
    return { present, stamp, unsent, base: mine?.base ?? saved?.base_version ?? version, own: !!mine || !!server };
  });

  const [history, setHistory] = useState<History>(() => startHistory(start.present));
  const [base, setBase] = useState(start.base);
  const [saveState, setSaveState] = useState<SaveState>(workflow?.draft ? "saved" : "idle");
  /** Set when the server refused a write; stays until the person chooses. */
  const [refused, setRefused] = useState<"draft" | "published" | null>(null);
  const draft = history.present;
  const changeList = useMemo(() => changes(published, draft), [published, draft]);
  const dirty = changeList.length > 0;

  // The person's own edits; loading a draft is not one.
  const touched = useRef(start.unsent);
  /** The draft holds more than what is published: a kept copy or a server draft. */
  const own = useRef(start.own);
  const serverUnsupported = useRef(false);
  /** The server draft this editor last read or wrote; every write names it. */
  const stamp = useRef(start.stamp);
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
    if (version === base || touched.current || own.current) return;
    setHistory(startHistory(published));
    setBase(version);
  }, [version, base, published]);

  /** What happened to a saved workflow that this draft does not know about. */
  const conflictIn = useCallback(
    (current: FactoryWorkflow): Conflict => {
      if (refused === "published" || (base && versionOf(current) !== base && dirty && (touched.current || own.current))) return { kind: "published" };
      const saved = current.draft;
      const theirs = saved ? draftOf(saved, published) : published;
      if (refused === "draft") return { kind: "draft", userId: saved?.updated_by ?? null, draft: theirs };
      // This person's own writes are not news; a second window of theirs is told by the server.
      if (saved?.updated_by && saved.updated_by !== me && newer(saved.updated_at, stamp.current) && changes(theirs, draft).length > 0)
        return { kind: "draft", userId: saved.updated_by, draft: theirs };
      return null;
    },
    [refused, base, dirty, published, me, draft],
  );
  // The stamp moves with a choice between two drafts, which also changes `draft`, `base` or `refused`.
  const conflict: Conflict = useMemo(() => (workflow && canEdit ? conflictIn(workflow) : null), [workflow, canEdit, conflictIn]);
  const blocked = conflict !== null;

  const workflowId = workflow?.id;
  const saveServer = save.mutateAsync;
  const dropServer = discard.mutateAsync;
  const hasServerDraft = useRef(!!workflow?.draft);

  /** Turns a refusal into the banner, once what is there now has been read. `false`: not one. */
  const refuse = useCallback(
    (error: unknown) => {
      const kind = refusalOf(error);
      if (!kind) return false;
      hasServerDraft.current = true;
      void qc.refetchQueries({ queryKey: issueWorkflowKeys.list(wsId) }).then(() => setRefused(kind));
      return true;
    },
    [qc, wsId],
  );

  useEffect(() => {
    if (!touched.current || !canEdit || held.current) return;
    if (!dirty) {
      setLocal(key, null);
      setSaveState("idle");
      if (!blocked && workflowId && hasServerDraft.current) {
        hasServerDraft.current = false;
        dropServer({ workflowId, stamp }).catch(refuse);
      }
      return;
    }
    setLocal(key, { draft, base, stamp: stamp.current, changed: new Date().toISOString() });
    // While someone else's work is in question, nothing is written over it.
    if (!workflowId || blocked || serverUnsupported.current) {
      setSaveState("idle");
      return;
    }
    setSaveState("saving");
    pending.current = setTimeout(() => {
      hasServerDraft.current = true;
      saveServer({ workflowId, stamp, ...(workflow?.version ? { base_version: base } : {}), ...documentOf(draft) }).then(
        () => {
          const kept = useFactoryUiStore.getState().drafts[key];
          if (kept) setLocal(key, { ...kept, stamp: stamp.current });
          setSaveState("saved");
        },
        (error: unknown) => {
          if (refuse(error)) return setSaveState("idle");
          const missing = error instanceof ApiError && (error.status === 404 || error.status === 405);
          if (missing) serverUnsupported.current = true;
          setSaveState(missing ? "idle" : "failed");
        },
      );
    }, SERVER_DELAY);
    return () => clearTimeout(pending.current);
  }, [draft, dirty, blocked, canEdit, key, base, workflowId, workflow?.version, setLocal, saveServer, dropServer, refuse]);

  /** Stops the autosave while publishing; `false` lets it run again. */
  const hold = useCallback((on: boolean) => {
    held.current = on;
    if (on) clearTimeout(pending.current);
  }, []);

  const takeTheirs = useCallback(() => {
    if (!workflow) return;
    const saved = workflow.draft;
    // After a publish, a draft made from the older version has nothing to offer.
    const current = !saved?.base_version || saved.base_version === versionOf(workflow);
    const theirs = saved && (conflict?.kind === "draft" || current) ? draftOf(saved, published) : null;
    stamp.current = saved?.updated_at ?? "";
    touched.current = false;
    own.current = !!theirs;
    hasServerDraft.current = !!saved;
    setRefused(null);
    setLocal(key, null);
    setHistory((h) => push(h, theirs ?? published));
    setBase((theirs && saved?.base_version) || versionOf(workflow));
    setSaveState(theirs ? "saved" : "idle");
    if (saved && !theirs && saved.updated_by === me) {
      hasServerDraft.current = false;
      dropServer({ workflowId: workflow.id, stamp }).catch(refuse);
    }
  }, [workflow, conflict, published, me, setLocal, key, dropServer, refuse]);

  const keepMine = useCallback(() => {
    if (!workflow) return;
    stamp.current = workflow.draft?.updated_at ?? "";
    hasServerDraft.current = !!workflow.draft;
    touched.current = true;
    setRefused(null);
    setBase(versionOf(workflow));
    // A new object, so the draft is written again over theirs.
    setHistory((h) => ({ ...h, present: { ...h.present } }));
  }, [workflow]);

  /** Forgets the draft, here and on the server. */
  const reset = useCallback(async () => {
    touched.current = false;
    own.current = false;
    setRefused(null);
    setLocal(key, null);
    setHistory(startHistory(published));
    setBase(version);
    setSaveState("idle");
    if (workflowId && hasServerDraft.current) {
      hasServerDraft.current = false;
      await dropServer({ workflowId, stamp }).catch(refuse);
    }
  }, [setLocal, key, published, version, workflowId, dropServer, refuse]);

  /** After publishing: the server dropped its draft, and nothing is left to keep here. */
  const published_ = useCallback(
    (saved: FactoryWorkflow) => {
      touched.current = false;
      own.current = false;
      setLocal(key, null);
      // An answer that could not be read leaves the draft as it was.
      // (A factory just created is opened afresh.)
      if (workflowId && saved?.id) {
        stamp.current = "";
        hasServerDraft.current = false;
        setRefused(null);
        setHistory(startHistory(draftOf(saved)));
        setBase(versionOf(saved));
      }
      setSaveState("idle");
    },
    [setLocal, key, workflowId],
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
    base,
    stamp,
    refuse,
    hold,
    takeTheirs,
    keepMine,
    reset,
    afterPublish: published_,
  };
}

export type DraftEditor = ReturnType<typeof useDraftEditor>;

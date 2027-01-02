"use client";

/**
 * The factory in edit mode: the same map, with a palette above it, one panel
 * beside it and a draft that changes nothing until it is published.
 */

import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, clientErrorMessage } from "@multica/core/api";
import { useAuthStore } from "@multica/core/auth";
import { stepLook } from "@multica/core/factory/step-name";
import { useWorkspaceId } from "@multica/core/hooks";
import { usePublishFactoryDraft, useSaveFactoryDraft } from "@multica/core/factory/mutations";
import { useUpdateIssueStatus } from "@multica/core/issue-statuses/mutations";
import { issueStatusKeys } from "@multica/core/issue-statuses/queries";
import { statusColumnKeys } from "@multica/core/issues";
import {
  isFixedWorkflowStatus,
  statusAcceptsHandoff,
  useCreateIssueWorkflow,
  useIssueWorkflows,
  useUpdateIssueWorkflow,
} from "@multica/core/issue-workflows";
import { projectListOptions } from "@multica/core/projects/queries";
import type {
  FactoryLive,
  FactoryWorkflow,
  IssueWorkflowMappingPlan,
} from "@multica/core/types";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@multica/ui/components/ui/alert-dialog";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { Spinner } from "@multica/ui/components/ui/spinner";
import { Redo2, Settings2, Undo2 } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useStartChatWithDraft } from "../chat/use-start-chat-with-draft";
import { useT } from "../i18n";
import { stepRefKeys } from "../workflows/step-instructions-editor";
import { WorkflowMappingDialog } from "../workflows/workflow-mapping-dialog";
import { AddStepDialog } from "./add-step";
import {
  addStep,
  blankStep,
  documentOf,
  draftOf,
  isNewKey,
  MAX_STEPS,
  moveStep,
  NEW_STATUS_COLOR,
  pathOf,
  pointsAtNew,
  problems,
  removeStep,
  referrers,
  REQUIRED,
  stepOf,
  withExistingStatuses,
  writeOf,
  type Change,
  type Draft,
} from "./draft";
import { FactoryMap, type MapEditing } from "./factory-map";
import { FactorySettings } from "./factory-settings";
import { hueOf } from "./format";
import { applyGift, decodeGift, type Gift } from "./gifts";
import { mappingPlanFrom, nearestPlan } from "./mapping-plan";
import { buildModel, type StatusInfo } from "./model";
import { Palette } from "./palette";
import { SidePanel } from "./side-panel";
import type { CardContext } from "./step-card";
import { StepEditor } from "./step-editor";
import { StepGlyph } from "./step-glyph";
import { useDraftEditor } from "./use-draft-editor";
import { useFactoryNames, useModelWords } from "./use-factory";
import { PANEL_OVERLAY_BELOW, useElementWidth } from "./use-width";

const FACTORY = "__factory__";

export interface FactoryEditorProps {
  /** Null for a factory not created yet. */
  workflow: FactoryWorkflow | null;
  seed: Draft;
  storageId: string | null;
  canEdit: boolean;
  canDuplicate: boolean;
  /** Statuses are shared by every board, so only admins create them. */
  canCreateStatus: boolean;
  live?: FactoryLive | null;
  /** The step to open first. */
  initialStep?: string | null;
  onClose?: () => void;
  onCreated: (workflowId: string) => void;
  onDuplicate?: () => void;
  /** Deletes the saved factory and leaves. */
  onDelete?: () => void;
  /** Names of the steps archived along with it: no other factory lists them. */
  archivedWithIt?: readonly string[];
}

export function FactoryEditor({
  workflow,
  seed,
  storageId,
  canEdit,
  canDuplicate,
  canCreateStatus,
  live,
  initialStep,
  onClose,
  onCreated,
  onDuplicate,
  onDelete,
  archivedWithIt,
}: FactoryEditorProps) {
  const { t, i18n } = useT("factory");
  const { t: issues } = useT("issues");
  const wsId = useWorkspaceId();
  const names = useFactoryNames();
  const words = useModelWords();
  const me = useAuthStore((s) => s.user?.id) ?? null;
  const qc = useQueryClient();
  const { workflows } = useIssueWorkflows(wsId);
  const { data: projects = [] } = useQuery(projectListOptions(wsId));
  const create = useCreateIssueWorkflow();
  const update = useUpdateIssueWorkflow();
  const updateStatus = useUpdateIssueStatus();
  const saveDraft = useSaveFactoryDraft();
  const publishDraft = usePublishFactoryDraft();
  const startChat = useStartChatWithDraft();
  const editor = useDraftEditor({ workflow, seed, storageId, canEdit });
  const catalogStatuses = names.catalog.activeStatuses;
  // An edit starts from the draft as shown: with the statuses that now exist.
  const editDraft = editor.edit;
  const edit = useCallback(
    (next: (now: Draft) => Draft, tag?: string) => editDraft((now) => next(withExistingStatuses(now, catalogStatuses)), tag),
    [editDraft, catalogStatuses],
  );
  const isDefault = !!workflow?.is_default;
  const catalog = names.catalog;
  // A status an admin adds while a template is open is used, not made twice.
  const draft = useMemo(() => withExistingStatuses(editor.draft, catalogStatuses), [editor.draft, catalogStatuses]);

  const [setRoot, width] = useElementWidth();
  const overlay = width > 0 && width < PANEL_OVERLAY_BELOW;
  const [chosen, setSelected] = useState<string | null>(initialStep ?? null);
  // A step that just became an existing status keeps its place, and stays chosen.
  const selected =
    chosen && isNewKey(chosen) && !stepOf(draft, chosen)
      ? (draft.steps[editor.draft.steps.findIndex((s) => s.status_key === chosen)]?.status_key ?? null)
      : chosen;
  // Wide, the factory's own settings sit beside the map; narrow, they are asked for.
  const panel = selected ?? (width >= PANEL_OVERLAY_BELOW ? FACTORY : null);
  const [adding, setAdding] = useState<{ index: number; zoneKey?: string } | null>(null);
  const [mapping, setMapping] = useState<IssueWorkflowMappingPlan | null>(null);
  const [confirm, setConfirm] = useState<"discard" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState("");
  const [ask, setAsk] = useState("");

  const baseOf = useCallback(
    (key: string): StatusInfo => {
      const step = stepOf(draft, key);
      if (step?.new_status)
        return { name: step.new_status.name, category: step.new_status.category ?? "started", color: step.new_status.color ?? NEW_STATUS_COLOR[step.new_status.category ?? "started"], icon: step.new_status.icon ?? null, missing: false };
      const found = names.statusOf(key);
      const look = draft.status_edits?.[key];
      return look ? { ...found, color: look.color ?? found.color, icon: look.icon ?? found.icon } : found;
    },
    [draft, names],
  );
  // The status as every factory shows it, under the step's own name and icon.
  const statusOf = useCallback((key: string): StatusInfo => stepLook(draft, key, baseOf(key)), [draft, baseOf]);
  const nameOf = useCallback((key: string) => statusOf(key).name, [statusOf]);
  const model = useMemo(() => buildModel(draft, statusOf, names.actorOf, words), [draft, statusOf, names.actorOf, words]);
  const changed = useMemo(() => new Set(editor.changes.flatMap((c) => (c.key ? [c.key] : []))), [editor.changes]);

  const addable = useMemo(
    () => statusColumnKeys(catalog).filter((key) => !isFixedWorkflowStatus(key) && !draft.steps.some((s) => s.status_key === key)),
    [catalog, draft.steps],
  );
  const usedBy = workflow ? projects.filter((p) => (workflow.is_default ? !p.workflow_id : workflow.project_ids.includes(p.id))) : [];
  const existingNames = useMemo(() => new Set(catalog.activeStatuses.map((s) => s.name.trim().toLocaleLowerCase())), [catalog.activeStatuses]);
  // Default keeps its own name, so it never clashes.
  const otherNames = new Set(isDefault ? [] : workflows.filter((w) => w.id !== workflow?.id).map((w) => w.name.trim().toLocaleLowerCase()));
  const found = problems(draft, canCreateStatus, existingNames, otherNames);
  // The caret goes to the name once: on a new factory without one, or when a
  // person asks for it, and the panel may not be open yet.
  const [naming, setNaming] = useState(() => !workflow && !seed.name.trim() && !initialStep);
  const named = useCallback(() => setNaming(false), []);
  const askForName = () => {
    setSelected(FACTORY);
    setNaming(true);
  };
  const problemText = found.map((p) => {
    if (p.kind === "name") return t(($) => $.problems.name);
    if (p.kind === "name_taken") return t(($) => $.problems.name_taken, { name: p.name });
    if (p.kind === "too_many") return t(($) => $.problems.limit);
    if (p.kind === "broken_reference") return t(($) => $.problems.broken_reference, { name: nameOf(p.key) });
    if (p.kind === "needs_admin") return t(($) => $.problems.needs_admin, { names: p.names.join(", ") });
    return t(($) => $.problems.duplicate_name, { name: p.name });
  });

  const remove = useCallback(
    (key: string) => {
      if ((REQUIRED as readonly string[]).includes(key)) return;
      // Instructions that send to it keep a marked reference to fix.
      const pointing = referrers(draft, key).filter((other) => stepRefKeys(stepOf(draft, other)!.instructions).includes(key));
      edit((now) => removeStep(now, key));
      setSelected((now) => (now === key ? null : now));
      if (pointing.length)
        toast.warning(
          issues(($) => $.workflows.editor.removed_referenced, {
            status: nameOf(key),
            steps: pointing.map(nameOf).join(issues(($) => $.workflows.list_separator)),
          }),
        );
    },
    [draft, edit, issues, nameOf],
  );

  const moveTo = useCallback(
    (key: string, index: number) => {
      const next = moveStep(draft, key, index);
      if (next === draft) return;
      edit((now) => moveStep(now, key, index));
      const path = pathOf(next);
      setAnnounce(t(($) => $.edit.moved, { name: nameOf(key), place: path.findIndex((s) => s.status_key === key) + 1, total: path.length }));
    },
    [draft, edit, nameOf, t],
  );
  const nudge = useCallback((key: string, by: -1 | 1) => moveTo(key, pathOf(draft).findIndex((s) => s.status_key === key) + by), [draft, moveTo]);

  const give = useCallback(
    (key: string, gift: Gift) => {
      const step = stepOf(draft, key);
      if (!step) return;
      edit((now) => applyGift(now, key, gift, !!step.new_status || statusAcceptsHandoff(key, catalog)));
    },
    [draft, edit, catalog],
  );

  const editing = useMemo<MapEditing | undefined>(
    () =>
      canEdit
        ? {
            changed,
            onInsert: (index, zoneKey) => setAdding({ index, zoneKey }),
            onMove: moveTo,
            onNudge: nudge,
            onDrop: (key, payload) => {
              const gift = decodeGift(payload);
              if (gift) give(key, gift);
            },
            onDelete: remove,
          }
        : undefined,
    [canEdit, changed, moveTo, nudge, give, remove],
  );

  const context = useMemo<CardContext>(
    () => ({
      mode: "edit",
      locale: i18n.language,
      me,
      hueOfAgent: (id) => hueOf(names.agents.find((a) => a.id === id)),
      maxChips: 0,
      onOpen: setSelected,
      onFollow: () => {},
      onToggleZone: () => {},
    }),
    [i18n.language, me, names.agents],
  );

  const insert = (step: ReturnType<typeof blankStep>) => {
    if (!adding) return;
    edit((now) => addStep(now, adding.zoneKey ? { ...step, zone_key: adding.zoneKey } : step, adding.index));
    setSelected(step.status_key);
    setAdding(null);
  };
  const addNew = (name: string) => {
    let n = 1;
    while (draft.steps.some((s) => s.status_key === `new:${n}`)) n++;
    insert(blankStep(`new:${n}`, { new_status: { name, category: "started" } }));
  };

  const running = (live?.steps ?? []).reduce((sum, s) => sum + s.by_state.working + s.by_state.queued, 0);
  const creating = !workflow;
  // Two versions of this factory: one is chosen before either is put in use.
  const canPublish = canEdit && !busy && !editor.conflict && found.length === 0 && (creating || editor.dirty);

  /**
   * A new factory is one create. A saved one is put in use from its server
   * draft. Either way the server creates the statuses the steps ask for.
   */
  const publish = async (statusMapping?: Record<string, string>) => {
    setBusy(true);
    editor.hold(true);
    // Icons and colors belong to the status, not to the workflow.
    const restyle = async () => {
      for (const [key, look] of Object.entries(draft.status_edits ?? {})) {
        const entry = catalog.entryOf(key);
        if (entry) await updateStatus.mutateAsync({ id: entry.id, ...(look as { color?: string; icon?: never }) });
      }
    };
    const write = { ...writeOf(draft, { isDefault }), ...(statusMapping ? { status_mapping: statusMapping } : {}) };
    try {
      let saved: FactoryWorkflow;
      if (!workflow) {
        await restyle();
        saved = (await create.mutateAsync({ ...write, name: draft.name.trim() })) as FactoryWorkflow;
        // Lines and instructions that name a new status go through the draft,
        // which holds them by placeholder.
        if (pointsAtNew(draft)) {
          try {
            await saveDraft.mutateAsync({ workflowId: saved.id, ...documentOf(draft) });
            saved = await publishDraft.mutateAsync({ workflowId: saved.id });
          } catch (error) {
            // The factory exists: open it, with what is missing still in its draft.
            editor.afterPublish(saved);
            onCreated(saved.id);
            throw error;
          }
        }
      } else {
        try {
          await saveDraft.mutateAsync({
            workflowId: workflow.id,
            stamp: editor.stamp,
            ...(workflow.version ? { base_version: editor.base } : {}),
            ...documentOf(draft, isDefault ? workflow.name : undefined),
          });
          await restyle();
          saved = await publishDraft.mutateAsync({ workflowId: workflow.id, status_mapping: statusMapping, draft_version: editor.stamp.current });
        } catch (error) {
          // A server without drafts takes the save itself.
          if (!(error instanceof ApiError && (error.status === 404 || error.status === 405))) throw error;
          await restyle();
          saved = (await update.mutateAsync({ id: workflow.id, ...write })) as FactoryWorkflow;
        }
      }
      // Publishing may have created statuses.
      void qc.invalidateQueries({ queryKey: issueStatusKeys.all(wsId) });
      setMapping(null);
      // A new step stays chosen under the key of the status made for it.
      const at = draft.steps.findIndex((s) => s.status_key === selected);
      if (selected && isNewKey(selected)) setSelected(saved.steps?.length ? (draftOf(saved).steps[at]?.status_key ?? null) : null);
      editor.afterPublish(saved);
      toast.success(creating ? t(($) => $.edit.created) : t(($) => $.edit.published));
      if (creating) onCreated(saved.id);
    } catch (error) {
      const plan = mappingPlanFrom(error);
      if (plan) setMapping(nearestPlan(plan, pathOf(editor.published), pathOf(draft).filter((s) => !s.new_status)));
      else if (editor.refuse(error)) setMapping(null);
      else toast.error(clientErrorMessage(error) ?? t(($) => $.edit.publish_failed));
    } finally {
      editor.hold(false);
      setBusy(false);
    }
  };

  const changeText = (change: Change) => {
    const key = change.key ?? "";
    const name =
      change.kind.startsWith("lane")
        ? (draft.lanes.find((l) => l.key === key) ?? editor.published.lanes.find((l) => l.key === key))?.name
        : change.kind.startsWith("zone")
          ? (draft.zones.find((z) => z.key === key) ?? editor.published.zones.find((z) => z.key === key))?.name
          : key && nameOf(key);
    return t(($) => $.changes[change.kind], { name: name ?? "" });
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || !canEdit) return;
    // A field keeps its own undo.
    if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable=true]")) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    if (key === "y" || event.shiftKey) editor.redo();
    else editor.undo();
  };

  const step = panel && panel !== FACTORY ? stepOf(draft, panel) : undefined;
  const stepModel = step ? [...model.path, ...model.aside, ...(model.done ? [model.done] : [])].find((s) => s.key === step.status_key) : undefined;
  const askName = names.agents.find((a) => !a.archived_at)?.name;
  const conflictText = () => {
    const conflict = editor.conflict;
    if (conflict?.kind !== "draft") return t(($) => $.edit.conflict_published);
    if (!conflict.userId || conflict.userId === me) return t(($) => $.edit.conflict_self);
    return t(($) => $.edit.conflict_draft, { name: names.members.find((m) => m.user_id === conflict.userId)?.name ?? "" });
  };
  // One draft per workflow, and whoever saved it last owns it.
  const owner = workflow?.draft?.updated_by;
  const ownerName = owner ? names.members.find((m) => m.user_id === owner)?.name : undefined;
  const savedText = ownerName ? t(($) => $.edit.saved_by, { name: ownerName }) : t(($) => $.edit.saved);
  const saveText = { idle: "", saving: t(($) => $.edit.saving), saved: savedText, failed: t(($) => $.edit.save_failed) }[editor.saveState];

  return (
    <div ref={setRoot} onKeyDown={onKeyDown} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-surface-border px-5 py-2">
        <h2 className="min-w-0 max-w-72 truncate text-title-sm font-semibold" title={draft.name}>{draft.name.trim() || t(($) => $.create.untitled)}</h2>
        <span className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
          <span className={cn("rounded-full px-2 py-0.5", editor.changes.length ? "bg-warning/15 text-foreground" : "bg-muted text-muted-foreground")}>
            {editor.changes.length ? t(($) => $.edit.changes, { count: editor.changes.length }) : t(($) => $.edit.no_changes)}
          </span>
          <span role="status" className="truncate" title={saveText}>{saveText}</span>
          {running > 0 && editor.dirty && <span className="truncate">{t(($) => $.edit.running, { count: running })}</span>}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {canEdit && (
            <>
              <IconButton variant="ghost" size="icon-sm" label={t(($) => $.edit.undo)} disabled={!editor.canUndo} onClick={editor.undo}>
                <Undo2 className="size-3.5" />
              </IconButton>
              <IconButton variant="ghost" size="icon-sm" label={t(($) => $.edit.redo)} disabled={!editor.canRedo} onClick={editor.redo}>
                <Redo2 className="size-3.5" />
              </IconButton>
            </>
          )}
          <IconButton variant="ghost" size="icon-sm" label={t(($) => $.editor.factory)} aria-pressed={panel === FACTORY} onClick={() => setSelected(panel === FACTORY ? null : FACTORY)}>
            <Settings2 className="size-3.5" />
          </IconButton>
          {editor.changes.length > 0 && (
            <Popover>
              <PopoverTrigger render={<Button variant="ghost" size="sm">{t(($) => $.changes.title)}</Button>} />
              <PopoverContent align="end" className="w-80 p-3">
                <ul className="max-h-72 space-y-1 overflow-y-auto text-body">
                  {editor.changes.map((change, i) => (
                    <li key={`${change.kind}:${change.key}:${i}`} className="break-words">{changeText(change)}</li>
                  ))}
                </ul>
              </PopoverContent>
            </Popover>
          )}
          {canEdit && editor.dirty && (
            <Button variant="ghost" size="sm" onClick={() => setConfirm("discard")}>{t(($) => $.edit.discard)}</Button>
          )}
          {canEdit && (
            <Button size="sm" disabled={!canPublish} aria-busy={busy} onClick={() => void publish()}>
              {busy && <Spinner className="size-3.5" />}
              {creating ? t(($) => $.edit.create) : t(($) => $.edit.publish)}
            </Button>
          )}
          {onClose && <Button variant="outline" size="sm" onClick={onClose}>{t(($) => $.edit.close)}</Button>}
        </div>
      </div>

      {!canEdit && <p className="shrink-0 border-b border-surface-border bg-muted/40 px-5 py-1.5 text-caption">{t(($) => $.edit.no_right)}</p>}
      {editor.conflict && (
        <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-surface-border bg-warning/10 px-5 py-1.5 text-caption">
          <span className="min-w-0 flex-1">
            {conflictText()}
          </span>
          <Button size="xs" variant="outline" onClick={editor.takeTheirs}>{t(($) => $.edit.take_theirs)}</Button>
          <Button size="xs" variant="ghost" onClick={editor.keepMine}>{t(($) => $.edit.keep_mine)}</Button>
        </div>
      )}
      {canEdit && problemText.length > 0 && (
        <ul role="alert" className="shrink-0 border-b border-surface-border px-5 py-1.5 text-caption text-destructive">
          {[...new Set(problemText)].map((text) => (
            <li key={text}>
              {found.some((p) => p.kind === "name" || p.kind === "name_taken") && text === problemText[0] ? (
                <button type="button" onClick={askForName} className="rounded-xs underline underline-offset-2">
                  {text}
                </button>
              ) : (
                text
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <Palette
          agents={names.agents}
          squads={names.squads}
          members={names.members}
          lanes={draft.lanes}
          zones={draft.zones}
          hint={t(($) => $.edit.palette_hint)}
          onApply={step ? (gift) => give(step.status_key, gift) : undefined}
        />
      )}

      <div className="relative flex min-h-0 flex-1">
        <FactoryMap
          name={draft.name}
          model={model}
          live={live ?? null}
          context={context}
          selected={step?.status_key ?? null}
          editing={editing}
          footer={
            canEdit && draft.steps.length < MAX_STEPS && model.path.length > 1 ? (
              <div className="flex px-10 pb-5">
                <Button variant="outline" size="sm" onClick={() => setAdding({ index: pathOf(draft).length })}>{t(($) => $.edit.add_step)}</Button>
              </div>
            ) : undefined
          }
        />
        {panel === FACTORY && (
          <SidePanel
            label={t(($) => $.editor.factory)}
            overlay={overlay}
            onClose={() => setSelected(null)}
            header={<h2 className="truncate text-title-sm font-semibold">{t(($) => $.editor.factory)}</h2>}
          >
            <FactorySettings
              naming={naming}
              onNamed={named}
              draft={draft}
              edit={edit}
              canEdit={canEdit}
              isDefault={isDefault}
              usedBy={usedBy}
              nameOf={nameOf}
              onDuplicate={workflow && canDuplicate ? onDuplicate : undefined}
              onDelete={workflow && canEdit && !isDefault && onDelete ? () => setConfirm("delete") : undefined}
            />
          </SidePanel>
        )}
        {step && stepModel && (
          <SidePanel
            key={step.status_key}
            label={t(($) => $.sheet.label, { name: stepModel.status.name })}
            overlay={overlay}
            onClose={() => setSelected(null)}
            header={
              <div className="flex items-center gap-3">
                <StepGlyph statusKey={step.status_key} status={stepModel.status} />
                <h3 className="min-w-0 flex-1 truncate text-title-sm font-semibold" title={stepModel.status.name}>{stepModel.status.name}</h3>
                {!isNewKey(step.status_key) && <code className="max-w-28 truncate font-mono text-caption text-muted-foreground">{step.status_key}</code>}
              </div>
            }
          >
            <StepEditor
              draft={draft}
              step={step}
              model={stepModel}
              status={baseOf(step.status_key)}
              edit={edit}
              canEdit={canEdit}
              workflowId={workflow?.id ?? null}
              workflows={workflows}
              others={addable}
              nameOf={nameOf}
              taskCount={live?.steps.find((s) => s.status_key === step.status_key)?.total ?? 0}
              onReplaced={setSelected}
              onDelete={() => remove(step.status_key)}
              onNudge={(by) => nudge(step.status_key, by)}
            />
          </SidePanel>
        )}
      </div>

      {canEdit && workflow && startChat && askName && (
        <form
          className="flex shrink-0 items-center gap-2 border-t border-surface-border px-5 py-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ask.trim()) return;
            startChat(`${t(($) => $.edit.ask_prompt, { factory: draft.name, id: workflow.id })}${ask.trim()}`);
            setAsk("");
          }}
        >
          <input
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            aria-label={t(($) => $.edit.ask_placeholder, { name: askName })}
            placeholder={t(($) => $.edit.ask_placeholder, { name: askName })}
            title={t(($) => $.edit.ask_note, { name: askName })}
            className="h-8 min-w-0 flex-1 rounded-md border border-surface-border bg-card px-3 text-body"
          />
          <Button type="submit" size="sm" variant="outline" disabled={!ask.trim()}>{t(($) => $.edit.send)}</Button>
        </form>
      )}

      <p aria-live="polite" className="sr-only">{announce}</p>

      <AddStepDialog
        open={adding !== null}
        available={addable}
        canCreateStatus={canCreateStatus}
        onClose={() => setAdding(null)}
        onExisting={(key) => insert(blankStep(key))}
        onNew={addNew}
      />
      <WorkflowMappingDialog
        open={mapping !== null}
        onOpenChange={(open) => !open && setMapping(null)}
        variant={{ kind: "edit", workflowName: draft.name.trim() }}
        plan={mapping}
        targetKeys={draft.steps.flatMap((s) => (s.new_status ? [] : [s.status_key]))}
        pending={busy}
        onConfirm={(value) => void publish(value)}
      />
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm === "delete" ? t(($) => $.editor.delete_factory) : t(($) => $.edit.discard_title)}</AlertDialogTitle>
            <AlertDialogDescription>{confirm === "delete" ? draft.name : t(($) => $.edit.discard_description)}</AlertDialogDescription>
            {confirm === "delete" && !!archivedWithIt?.length && (
              <p className="max-h-32 overflow-y-auto text-body break-words text-muted-foreground">
                {t(($) => $.delete.steps, { names: archivedWithIt.join(issues(($) => $.workflows.list_separator)) })}
              </p>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t(($) => $.edit.cancel)}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const what = confirm;
                setConfirm(null);
                if (what === "delete") onDelete?.();
                else void editor.reset();
              }}
            >
              {confirm === "delete" ? t(($) => $.editor.delete_factory) : t(($) => $.edit.discard)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

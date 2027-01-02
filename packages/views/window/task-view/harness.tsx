"use client";

/**
 * The centre of a studio on synthetic data, at the size the frame gives it.
 * For looking at it without a server: `apps/desktop/test/task-view-harness`.
 */

import { useEffect, useState } from "react";
import type { CanvasFrameSummary } from "@multica/core/design-canvas";
import { useDossierFocus } from "@multica/core/dossier/focus-store";
import type { SupportedLocale } from "@multica/core/i18n";
import { Link2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { RESOURCES } from "../../locales";
import { useT } from "../../i18n";
import type { DesignCanvasHost, DesignCanvasSurfaceProps } from "../../platform/design-canvas";
import type { IssueCode } from "../../platform/issue-code";
import type { PlanHost } from "../../projects/components/plan/plan-host";
import { TaskChat } from "../../task-chat";
import { CanvasDocumentsView } from "./canvas-docs-view";
import { useTaskCanvasLiveContext } from "./canvas-live-context-store";
import { FixtureWorkspace, NO_CODE_HOST } from "./fixture-workspace";
import {
  DOSSIER_AUDIT,
  DOSSIER_BEGUN,
  DOSSIER_CONTESTED,
  DOSSIER_EMPTY,
  DOSSIER_READY,
  dossierOptions,
  dossierServer,
  branchingDiagram,
  longDossier,
  manyPoints,
} from "../../dossier/fixtures";
import { FactoryPage } from "../../factory/factory-page";
import { PassTaskDialog } from "../../delivery/pass-task-dialog";
import { StudioStart } from "../../dossier/studio-start";
import { fixtureApi, fixtureData, type FixtureOptions } from "./fixtures";
import { TaskCentre } from "./task-view";

const SYNTHETIC_CANVAS_URL = "https://canvas.example.com/c/demo_v1";
const SYNTHETIC_CANVAS_NAME = "Catalog V1";
const SYNTHETIC_CANVAS_NOTE = "Component set";

function svgThumb(title: string, subtitle: string, accent: string, tall = false) {
  const w = tall ? 180 : 320;
  const h = 200;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
    <rect width="${w}" height="${h}" rx="6" fill="white" stroke="rgb(226,232,240)"/>
    <rect width="${w}" height="28" rx="6" fill="rgb(248,250,252)"/>
    <rect x="12" y="10" width="76" height="8" rx="4" fill="${accent}" opacity="0.85"/>
    <rect x="12" y="42" width="${w - 24}" height="14" rx="3" fill="rgb(241,245,249)"/>
    <text x="16" y="53" font-family="system-ui,sans-serif" font-size="10" fill="rgb(51,65,85)">${title}</text>
    <rect x="12" y="66" width="${w - 24}" height="68" rx="4" fill="rgb(248,250,252)" stroke="rgb(226,232,240)"/>
    <text x="18" y="84" font-family="system-ui,sans-serif" font-size="9" fill="rgb(100,116,139)">${subtitle}</text>
    <rect x="18" y="96" width="${Math.round((w - 48) * 0.65)}" height="8" rx="3" fill="rgb(226,232,240)"/>
    <rect x="18" y="110" width="${Math.round((w - 48) * 0.45)}" height="8" rx="3" fill="rgb(226,232,240)"/>
    <rect x="12" y="148" width="72" height="22" rx="4" fill="${accent}"/>
    <rect x="92" y="148" width="60" height="22" rx="4" fill="rgb(241,245,249)"/>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const SYNTHETIC_FRAMES: CanvasFrameSummary[] = [
  {
    id: "fr_s1",
    canvasId: "demo_v1",
    name: "S1 · Queue list",
    width: 1440,
    height: 900,
    updatedAt: 1_798_826_600_000,
    approval: { status: "ready_for_dev", statusId: "approved", category: "approved" },
  },
  {
    id: "fr_s2",
    canvasId: "demo_v1",
    name: "S2 · Upload missing",
    width: 1440,
    height: 900,
    updatedAt: 1_798_826_620_000,
    approval: { status: "ready_for_dev", statusId: "approved", category: "approved" },
  },
  {
    id: "fr_s3",
    canvasId: "demo_v1",
    name: "S3 · Photo review",
    width: 1440,
    height: 900,
    updatedAt: 1_798_826_642_000,
    approval: { status: "needs_review", statusId: "review", category: "review" },
    noteCount: 2,
  },
  {
    id: "fr_m1",
    canvasId: "demo_v1",
    name: "M1 · Field capture",
    width: 390,
    height: 844,
    updatedAt: 1_798_826_650_000,
    approval: { status: "ready_for_dev", statusId: "approved", category: "approved" },
  },
];

const SYNTHETIC_THUMBS: Record<string, string> = {
  fr_s1: svgThumb("S1 · Queue list", "Four pending orders", "rgb(59,130,246)"),
  fr_s2: svgThumb("S2 · Upload missing", "Drop slip image here", "rgb(16,185,129)"),
  fr_s3: svgThumb("S3 · Photo review", "One digit needs check", "rgb(245,158,11)"),
  fr_m1: svgThumb("M1 · Field", "Offline queue", "rgb(99,102,241)", true),
};

function SyntheticCanvasSurface({ canvasUrl, onSelectionChange, onSurfaceStateChange }: DesignCanvasSurfaceProps) {
  const { t } = useT("factory");
  const [selectedId, setSelectedId] = useState("fr_s3");
  const frame = SYNTHETIC_FRAMES.find((f) => f.id === selectedId) ?? SYNTHETIC_FRAMES[0]!;
  const plainFrame = t(($) => $.view.canvas.plain_frame);

  useEffect(() => {
    const href = `${canvasUrl}?frame=${frame.id}`;
    onSurfaceStateChange?.({
      url: href,
      loading: false,
      canGoBack: true,
      canGoForward: false,
      error: null,
    });
    onSelectionChange?.({
      location: { canvasId: "demo_v1", frameId: frame.id },
      href,
      frame,
      elementName: null,
      canvasName: SYNTHETIC_CANVAS_NAME,
      liveContext: { key: `demo_v1:${frame.id}`, label: frame.name, detail: plainFrame, href },
      signedOut: false,
    });
  }, [canvasUrl, frame, plainFrame, onSelectionChange, onSurfaceStateChange]);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-muted/30">
      <div className="flex flex-1 flex-col gap-4 overflow-auto p-5">
        <div className="inline-flex w-fit items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-caption shadow-surface">
          <span className="font-semibold text-foreground">{SYNTHETIC_CANVAS_NAME}</span>
          <span className="text-muted-foreground">{SYNTHETIC_CANVAS_NOTE}</span>
        </div>
        <div className="grid grid-cols-2 gap-4">
          {SYNTHETIC_FRAMES.map((item) => {
            const active = item.id === selectedId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedId(item.id)}
                className={`flex flex-col overflow-hidden rounded-lg border bg-card text-left transition ${
                  active ? "ring-2 ring-brand" : "border-border"
                }`}
              >
                <div className="flex items-center justify-between border-b px-3 py-1.5 text-caption">
                  <span className="font-medium text-foreground">{item.name}</span>
                  <span className="text-micro text-muted-foreground">
                    {item.width} × {item.height}
                  </span>
                </div>
                <div className="flex h-44 items-center justify-center bg-muted/20 p-3">
                  <img
                    src={SYNTHETIC_THUMBS[item.id]}
                    alt={item.name}
                    className="max-h-full max-w-full rounded-sm object-contain"
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const SYNTHETIC_CANVAS_HOST: DesignCanvasHost = {
  Surface: SyntheticCanvasSurface,
  checkSession: async () => ({ ok: true, user: { id: "u1", name: "Sam" } }),
  readCanvasName: async () => ({ ok: true, name: SYNTHETIC_CANVAS_NAME }),
  readCanvasFrames: async () => ({
    ok: true,
    overview: {
      id: "demo_v1",
      name: SYNTHETIC_CANVAS_NAME,
      role: "edit",
      frames: [
        ...SYNTHETIC_FRAMES.map((frame) => ({ ...frame, componentIds: ["cp_check", "cp_photo", "cp_table"] })),
        { id: "fr_s1_e", canvasId: "demo_v1", name: "S1 · Queue list Empty", width: 1440, height: 900, updatedAt: 1, approval: null },
        { id: "fr_s1_l", canvasId: "demo_v1", name: "S1 · Queue list Loading", width: 1440, height: 900, updatedAt: 1, approval: null },
        { id: "fr_s1_err", canvasId: "demo_v1", name: "S1 · Queue list Error", width: 1440, height: 900, updatedAt: 1, approval: null },
        { id: "fr_s2_u", canvasId: "demo_v1", name: "S2 · Upload missing Sending", width: 1440, height: 900, updatedAt: 1, approval: null },
        { id: "fr_s2_f", canvasId: "demo_v1", name: "S2 · Upload missing Failed", width: 1440, height: 900, updatedAt: 1, approval: null },
        { id: "fr_s3_u", canvasId: "demo_v1", name: "S3 · Photo review Unreadable", width: 1440, height: 900, updatedAt: 1, approval: null },
        { id: "fr_s3_z", canvasId: "demo_v1", name: "S3 · Photo review Zoomed", width: 1440, height: 900, updatedAt: 1, approval: null },
        { id: "fr_m1_o", canvasId: "demo_v1", name: "M1 · Field capture Offline", width: 390, height: 844, updatedAt: 1, approval: null },
        { id: "fr_m1_q", canvasId: "demo_v1", name: "M1 · Field capture Queued", width: 390, height: 844, updatedAt: 1, approval: null },
      ],
      components: [
        { id: "cp_check", name: "CheckLine", createdAt: Date.now(), updatedAt: Date.now(), imported: false, codePath: "ui/CheckLine.tsx" },
        { id: "cp_photo", name: "PhotoPanel", createdAt: 1, updatedAt: Date.now(), imported: false, codePath: "ui/PhotoPanel.tsx" },
        { id: "cp_table", name: "DataTable", createdAt: 1, updatedAt: 1, imported: true, codePath: "ui/DataTable.tsx" },
      ],
      tokens: [
        { name: "--surface", type: "color", updatedAt: 1 },
        { name: "--warning", type: "color", updatedAt: 1 },
      ],
      frameStatuses: [
        { id: "draft", name: "Draft", category: "draft" },
        { id: "review", name: "Ready for review", category: "review" },
        { id: "approved", name: "Approved", category: "approved" },
        { id: "done", name: "Implemented", category: "done" },
      ],
    },
  }),
  readFrame: async (_url, frameId) => {
    const found = SYNTHETIC_FRAMES.find((f) => f.id === frameId) ?? SYNTHETIC_FRAMES[0]!;
    return { ok: true, frame: found, elementName: null };
  },
  readThumbnail: async (_url, frameId) => ({
    ok: true,
    dataUrl: SYNTHETIC_THUMBS[frameId] ?? SYNTHETIC_THUMBS.fr_s1!,
  }),
  approveFrame: async (req) => ({
    ok: true,
    frame: {
      ...(SYNTHETIC_FRAMES.find((f) => f.id === req.frameId) ?? SYNTHETIC_FRAMES[0]!),
      updatedAt: req.expectedUpdatedAt + 1000,
      approval: { status: "ready_for_dev", statusId: "approved", category: "approved" },
    },
  }),
};

const CANVAS_DOCS_DESCRIPTION = [
  "Screen states requested for this task:",
  `- **S1 · Queue list**: Default, Empty, Loading, Error`,
  `- **S2 · Upload missing**: Default, Sending, Failed`,
  `- **S3 · Photo review**: Default, Unreadable, Zoomed, Damaged photo`,
  `- **M1 · Field capture**: Online, Offline, Queued`,
  "",
  `Linked screens: ${SYNTHETIC_CANVAS_URL}?frame=fr_s1 ${SYNTHETIC_CANVAS_URL}?frame=fr_s2 ${SYNTHETIC_CANVAS_URL}?frame=fr_s3 ${SYNTHETIC_CANVAS_URL}?frame=fr_m1`,
].join("\n");

interface Scene {
  options: FixtureOptions;
  sheet?: boolean;
  look?: string;
  /** The start of a task in place of the centre; a key opens one starting point. */
  start?: string | true;
  /** The section being talked about. */
  talk?: string;
  /** The studio's map in place of the centre. */
  map?: boolean;
  /** The decision, as the chat and the frame's header open it. */
  pass?: boolean;
  splitCanvas?: boolean;
  canvasDocs?: boolean;
}

const SCENES: Record<string, Scene> = {
  changes: { options: { status: "in_progress", verdicts: false, pull: null } },
  criteria: { options: { status: "prove" } },
  preview: { options: { status: "try", running: false } },
  review: { options: { status: "in_review", running: false } },
  release: { options: { status: "ship", running: false } },
  sheet: { options: { status: "in_progress" }, sheet: true },
  document: { options: { status: "shape", running: false, pull: null } },
  past: { options: { status: "in_review", running: false }, look: "prove" },
  automation: {
    options: {
      status: "in_review",
      running: false,
      verdicts: false,
      title: "Update a vulnerable library",
      description: "A library of the app has a known flaw. The next version corrects it.",
      foundBy: "Security watch",
      foundSeverity: "high",
    },
  },
  guest: { options: { status: "in_review", role: "guest" } },
  empty: { options: { status: "try", environments: false, running: false } },
  map: {
    options: dossierOptions(DOSSIER_EMPTY, {
      steps: [
        { key: "todo", name: "Received", icon: "inbox", category: "unstarted" },
        { key: "read", name: "Read up" },
        { key: "talk", name: "Talk it over", view: "dossier", back: "read" },
        { key: "weigh", name: "Weigh" },
        { key: "done", name: "Decided", category: "done" },
        { key: "cancelled", name: "Dropped", category: "closed" },
      ],
    }),
    map: true,
  },
  start: { options: dossierOptions(DOSSIER_EMPTY), start: true },
  "start-fields": { options: dossierOptions(DOSSIER_EMPTY), start: "fault" },
  "start-audit": { options: dossierOptions(DOSSIER_EMPTY), start: "look-over" },
  "start-plain": { options: dossierOptions(DOSSIER_EMPTY, { startingPoints: [] }), start: true },
  "start-many": { options: dossierOptions(DOSSIER_EMPTY, { startingPoints: manyPoints(20) }), start: true },
  dossier: { options: dossierOptions(DOSSIER_BEGUN, { metadata: { dossier_start: "request" } }) },
  "dossier-contested": { options: dossierOptions(DOSSIER_CONTESTED, { metadata: { dossier_start: "request" } }), talk: "pitch" },
  "dossier-empty": { options: dossierOptions(DOSSIER_EMPTY, { metadata: { dossier_start: "request" } }) },
  "dossier-ready": { options: dossierOptions(DOSSIER_READY, { metadata: { dossier_start: "request" } }) },
  "dossier-long": { options: dossierOptions(longDossier(30)) },
  "dossier-diagram": { options: dossierOptions(branchingDiagram(30)) },
  "dossier-guest": { options: dossierOptions(DOSSIER_READY, { metadata: { dossier_start: "request" }, role: "guest" }) },
  pass: { options: dossierOptions(DOSSIER_READY, { metadata: { dossier_start: "request" } }), pass: true },
  audit: { options: dossierOptions(DOSSIER_AUDIT, { metadata: { dossier_start: "look-over" }, title: "Look the whole shop over" }) },
  canvas: {
    options: {
      steps: [
        { key: "brief", name: "Brief" },
        { key: "screens", name: "Screens", view: "canvas" },
        { key: "handoff", name: "Handoff" },
      ],
      status: "screens",
      running: false,
      verdicts: false,
      pull: null,
      canvasUrl: SYNTHETIC_CANVAS_URL,
      title: "Slip photo hard to read",
    },
    splitCanvas: true,
  },
  "canvas-docs": {
    options: {
      steps: [
        { key: "brief", name: "Brief" },
        { key: "screens", name: "Screens", view: "canvas" },
        { key: "docs", name: "Screen docs" },
      ],
      status: "docs",
      running: false,
      verdicts: true,
      designPatch: [
        "@@ -40,3 +40,5 @@",
        " ## Photos",
        "+- A photo to read takes the whole column and opens full size in one click.",
        "+- A character the reader cannot make out is named, never guessed.",
        " ## Tables",
      ].join("\n"),
      canvasUrl: SYNTHETIC_CANVAS_URL,
      description: CANVAS_DOCS_DESCRIPTION,
      title: "Order balance visible everywhere",
    },
    canvasDocs: true,
  },
};

const ICON = <Link2 className="size-3.5" />;

const HOST: IssueCode = {
  ...NO_CODE_HOST,
  // Stands for the desktop app's chips, which need its Linear and GitHub bridge.
  TicketChips: () => (
    <div className="flex gap-1.5">
      <Button variant="outline" size="xs" className="h-7">
        <span className="font-medium">ABC-212</span>
        <span className="text-muted-foreground">In progress</span>
      </Button>
      <Button variant="outline" size="xs" className="h-7 border-dashed">
        {ICON}
        Link a ticket
      </Button>
    </div>
  ),
  // Stands for the desktop app's web view.
  Page: () => (
    <div className="flex h-full w-full flex-col gap-2 bg-muted p-4">
      <div className="h-6 w-56 rounded-md bg-background" />
      <div className="flex-1 rounded-md bg-background p-4">
        <div className="mb-3 h-4 w-72 rounded-sm bg-muted" />
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="mb-2 h-6 rounded-sm bg-muted" />
        ))}
      </div>
    </div>
  ),
};

const DAY = 24 * 60 * 60_000;
const PLAN_HOST: PlanHost = {
  readBranches: async () => ({
    here: true,
    offline: null,
    readAt: Date.now(),
    branches: [
      { name: "dev", commit: "1".repeat(40), at: Date.now() - 3600_000, behind: null },
      {
        name: "staging",
        commit: "2".repeat(40),
        at: Date.now() - DAY,
        behind: { pulls: [], others: 0 },
      },
      {
        name: "main",
        commit: "3".repeat(40),
        at: Date.now() - 6 * DAY,
        behind: {
          pulls: [
            { number: 301, title: "Correct an order in one move" },
            { number: 305, title: "Deposit on a quote" },
            { number: 309, title: "Pictures kept while offline" },
            { number: 312, title: "Sort the schedule" },
          ],
          others: 0,
        },
      },
    ],
  }),
};

function SplitCanvasStage({
  looked,
  setLooked,
  sheet,
  setSheet,
}: {
  looked: string | null;
  setLooked: (next: string | null) => void;
  sheet: boolean;
  setSheet: (next: boolean) => void;
}) {
  const liveContext = useTaskCanvasLiveContext("issue-1");
  return (
    <div className="flex h-full w-full min-h-0 min-w-0">
      <div className="w-[340px] shrink-0 border-r">
        <TaskChat issueId="issue-1" liveContext={liveContext} />
      </div>
      <div className="min-w-0 flex-1">
        <TaskCentre issueId="issue-1" lookedAt={looked} onLook={setLooked} sheet={sheet} onSheetChange={setSheet} />
      </div>
    </div>
  );
}

export function TaskViewHarness({
  scene = "changes",
  locale = "en",
  width = 992,
  height = 679,
}: {
  scene?: string;
  locale?: SupportedLocale;
  width?: number;
  height?: number;
}) {
  const chosen = SCENES[scene] ?? SCENES.changes!;
  const [{ api, data, workflowId, projectId }] = useState(() => {
    const data = fixtureData(chosen.options);
    const dossier: Record<string, (...args: never[]) => unknown> = chosen.options.startingPoints ? dossierServer(data).calls : {};
    const map: Record<string, (...args: never[]) => unknown> = chosen.map
      ? {
          getFactoryLive: () => ({ supported: true, workflow_id: data.project.workflow_id, steps: [], lost: 0, days: 30, generated_at: new Date().toISOString() }),
          getFactorySummaries: () => ({ supported: true, workflows: [] }),
          listFactoryTasks: () => ({ supported: true, tasks: [], total: 0, next_cursor: null }),
          getIssueViewPreference: () => ({ prefs: { hidden: [], order: [] } }),
        }
      : {};
    return { api: fixtureApi(data, { ...dossier, ...map }), data, workflowId: data.project.workflow_id, projectId: data.project.id };
  });
  useState(() => useDossierFocus.getState().pick("issue-1", chosen.talk ?? null));
  const [sheet, setSheet] = useState(!!chosen.sheet);
  const [looked, setLooked] = useState<string | null>(chosen.look ?? null);
  return (
    <FixtureWorkspace
      api={api}
      locale={locale}
      resources={{ [locale]: RESOURCES[locale] }}
      host={HOST}
      planHost={PLAN_HOST}
      designCanvasHost={SYNTHETIC_CANVAS_HOST}
    >
      <div className="overflow-hidden bg-background text-body text-foreground" style={{ width, height }}>
        {chosen.canvasDocs ? (
          <div className="flex h-full w-full min-h-0 min-w-0">
            <div className="w-[340px] shrink-0 border-r">
              <TaskChat issueId="issue-1" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <CanvasDocumentsView
                issue={data.issue as never}
                stepName="Screen docs"
                readOnly={false}
                guest={false}
                onOpenSheet={() => setSheet(true)}
                onSendMessage={async () => true}
              />
            </div>
          </div>
        ) : chosen.splitCanvas ? (
          <SplitCanvasStage looked={looked} setLooked={setLooked} sheet={sheet} setSheet={setSheet} />
        ) : chosen.map ? (
          <FactoryPage projectId={projectId} />
        ) : chosen.start ? (
          <StudioStart workflowId={workflowId} startKey={chosen.start === true ? null : chosen.start} onCreated={() => {}} />
        ) : (
          <TaskCentre issueId="issue-1" lookedAt={looked} onLook={setLooked} sheet={sheet} onSheetChange={setSheet} />
        )}
        {chosen.pass && <PassTaskDialog issueId="issue-1" open onOpenChange={() => {}} />}
      </div>
    </FixtureWorkspace>
  );
}

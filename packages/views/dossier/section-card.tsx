"use client";

/** One section of a dossier: its state, who wrote it last, its words, and the ways to change it. */

import { useState } from "react";
import { parseCode, parseCriteria, parseDiagram, parseFindings, parseItems, parseOptions, parseSources, splitObjections } from "@multica/core/dossier";
import type { IssueDossierSection } from "@multica/core/dossier/schema";
import { useDossierSectionStore } from "@multica/core/dossier/section-store";
import type { Attachment } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import {
  CircleHelp,
  FileCode,
  FileText,
  Flag,
  Globe,
  History,
  List,
  ListChecks,
  Network,
  Pencil,
  Scale,
  ScanLine,
  type IconComponent,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT, useTimeAgo } from "../i18n";
import { ObjectForm, Objections } from "./objections";
import { SectionBody } from "./section-bodies";
import { SectionEditor } from "./section-editor";
import { SectionHistory } from "./section-history";
import { Writer } from "./writer";

const ICONS: Record<IssueDossierSection["kind"], IconComponent> = {
  text: FileText,
  list: List,
  options: Scale,
  criteria: ListChecks,
  sources: Globe,
  findings: ScanLine,
  unchecked: CircleHelp,
  code: FileCode,
  diagram: Network,
};

/** What its header says of a section, and how loud. */
export function useSectionState(section: IssueDossierSection): { text: string; tone?: "success" | "warning" } | null {
  const { t } = useT("dossier");
  const { kind } = section;
  const { objections, rest: body } = splitObjections(section.body);
  if (objections.some((o) => !o.settled)) return { text: t(($) => $.state.to_settle), tone: "warning" };
  if (!body.trim()) return { text: t(($) => $.state.empty) };
  const count = (n: number, key: "criteria" | "sources" | "items" | "unchecked" | "files", tone?: "warning") =>
    n > 0 ? { text: t(($) => $.state[key], { count: n }), tone } : null;
  switch (kind) {
    case "options": {
      const { options } = parseOptions(body);
      if (options.length === 0) return null;
      return options.some((o) => o.chosen)
        ? { text: t(($) => $.state.settled), tone: "success" }
        : { text: t(($) => $.state.to_settle), tone: "warning" };
    }
    case "criteria":
      return count(parseCriteria(body).length, "criteria");
    case "sources":
      return count(parseSources(body).length, "sources");
    case "list":
      return count(parseItems(body).length, "items");
    case "unchecked":
      return count(parseItems(body).length, "unchecked", "warning");
    case "code":
      // A file still to be made was not read.
      return count(parseCode(body).filter((f) => f.state !== "create").length, "files");
    case "diagram":
      return parseDiagram(body).some((b) => b.state === "create" || b.state === "change") ? { text: t(($) => $.state.proposal) } : null;
    case "findings": {
      const findings = parseFindings(body);
      return findings.length > 0
        ? { text: t(($) => $.state.kept, { kept: findings.filter((f) => f.kept).length, count: findings.length }) }
        : null;
    }
    default:
      return null;
  }
}

export interface SectionCardProps {
  issueId: string;
  section: IssueDossierSection;
  /** What goes in it, as its starting point says. */
  help?: string;
  picked: boolean;
  onPick: () => void;
  /** Written by somebody else since the reader last looked. */
  fresh: boolean;
  readOnly: boolean;
  /** False on a server that does not write or remember single sections. */
  live: boolean;
  attachments?: Attachment[];
  children?: React.ReactNode;
  className?: string;
}

export function SectionCard({ issueId, section, help, picked, onPick, fresh, readOnly, live, attachments, children, className }: SectionCardProps) {
  const { t } = useT("dossier");
  const ago = useTimeAgo();
  const { getActorName } = useActorName();
  const drafted = useDossierSectionStore((s) => !!s.drafts[issueId]?.[section.key]);
  const [editing, setEditing] = useState(false);
  const [objecting, setObjecting] = useState(false);
  const [history, setHistory] = useState(false);
  const state = useSectionState(section);
  const Icon = ICONS[section.kind];
  const { objections, rest } = splitObjections(section.body);
  const empty = !rest.trim();
  const canWrite = live && !readOnly;
  const by = section.updated_by_type && section.updated_by_id ? getActorName(section.updated_by_type, section.updated_by_id) : null;

  return (
    <section
      aria-label={section.title}
      data-section={section.key}
      // The title is the same button for the keyboard.
      onClick={(event) => {
        if (!(event.target as Element).closest("button, a, input, textarea, [contenteditable], [role=checkbox]")) onPick();
      }}
      className={cn(
        "group/section flex min-w-0 cursor-default flex-col gap-2 rounded-card border bg-card px-4 py-3 shadow-surface hover:border-input",
        picked && "border-brand/65 hover:border-brand/65",
        className,
      )}
    >
      <header className="flex min-w-0 items-center gap-2">
        <Icon aria-hidden className="size-3.5 shrink-0 text-(--box-icon,var(--brand))" />
        <h3 className="min-w-0 text-label font-semibold">
          <button type="button" aria-pressed={picked} onClick={onPick} title={t(($) => $.view.talk_about)} className="block max-w-full truncate rounded-xs">
            <bdi>{section.title}</bdi>
          </button>
        </h3>
        {fresh && <span className="shrink-0 rounded-sm bg-brand/15 px-1.5 text-micro font-semibold text-brand">{t(($) => $.view.just_changed)}</span>}
        {drafted && !editing && canWrite && (
          <Button size="xs" variant="outline" className="h-5 shrink-0 px-1.5 text-micro" onClick={() => setEditing(true)}>{t(($) => $.view.unsaved)}</Button>
        )}
        <span className="ml-auto flex min-w-0 shrink-0 items-center gap-2 text-caption text-muted-foreground">
          {/* Who, when and the ways in wait for a pointer or the keyboard; a touch screen has neither. */}
          <span className="flex min-w-0 items-center gap-2 opacity-0 transition-opacity duration-100 group-focus-within/section:opacity-100 group-hover/section:opacity-100 [@media(hover:none)]:opacity-100">
            {section.updated_at && !empty && (
              <span className="hidden min-w-0 items-center gap-1.5 @lg/view:flex">
                <Writer type={section.updated_by_type} id={section.updated_by_id} className="max-w-32" />
                <time dateTime={section.updated_at}>{ago(section.updated_at)}</time>
              </span>
            )}
            {live && (
              <span className="-my-1 flex items-center">
                <IconButton variant="ghost" size="icon-xs" label={t(($) => $.history.open, { name: section.title })} onClick={() => setHistory(true)}>
                  <History />
                </IconButton>
                {canWrite && !editing && !objecting && (
                  <IconButton variant="ghost" size="icon-xs" label={t(($) => $.objection.object, { name: section.title })} onClick={() => setObjecting(true)}>
                    <Flag />
                  </IconButton>
                )}
                {canWrite && !editing && (
                  <IconButton variant="ghost" size="icon-xs" label={t(($) => $.view.edit, { name: section.title })} onClick={() => setEditing(true)}>
                    <Pencil />
                  </IconButton>
                )}
              </span>
            )}
          </span>
          {state && (
            <span className={cn("font-medium tabular-nums", state.tone === "success" && "text-success", state.tone === "warning" && "text-warning")}>{state.text}</span>
          )}
        </span>
      </header>
      {editing ? (
        <SectionEditor issueId={issueId} section={section} by={by} attachments={attachments} onClose={() => setEditing(false)} />
      ) : empty ? (
        <div className="flex min-w-0 items-center gap-2 text-label text-muted-foreground">
          <p dir="auto" className="min-w-0 flex-1">{help || t(($) => $.view.nothing_yet)}</p>
          {canWrite && (
            <Button size="xs" variant="ghost" onClick={() => setEditing(true)}>{t(($) => $.view.write)}</Button>
          )}
        </div>
      ) : (
        (children ?? <SectionBody issueId={issueId} section={section} attachments={attachments} readOnly={!canWrite} />)
      )}
      {!editing && <Objections issueId={issueId} sectionKey={section.key} objections={objections} readOnly={!canWrite} />}
      {objecting && !editing && <ObjectForm issueId={issueId} sectionKey={section.key} title={section.title} onClose={() => setObjecting(false)} />}
      {history && <SectionHistory issueId={issueId} section={section} readOnly={readOnly} onClose={() => setHistory(false)} />}
    </section>
  );
}

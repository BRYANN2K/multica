"use client";

/** What a section looks like, by its kind. Each falls back to its text when it cannot be read as that kind. */

import { useId, useState } from "react";
import { parseCode, parseCriteria, parseDiagram, parseItems, parseOptions, parseSources, chooseOption, splitList, splitObjections, type CodeFile, type DossierOption, type SourceType } from "@multica/core/dossier";
import type { IssueDossierSection } from "@multica/core/dossier/schema";
import type { Attachment } from "@multica/core/types";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { BookOpen, Building2, Check, CircleDot, CircleHelp, ExternalLink, FileCode, Link2, ListChecks, Plus, type IconComponent } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { ReadonlyContent } from "../editor";
import { useT } from "../i18n";
import { ViewLine } from "../window/task-view/shell";
import { Diagram } from "./diagram";
import { useSectionWriter } from "./use-section-writer";

export interface SectionBodyProps {
  issueId: string;
  section: IssueDossierSection;
  attachments?: Attachment[];
  /** Nothing in it can be changed. */
  readOnly: boolean;
}

export function SectionBody(props: SectionBodyProps) {
  const { attachments } = props;
  // Objections are shown by the card. A choice is written over the whole text, which keeps them.
  const section = { ...props.section, body: splitObjections(props.section.body).rest };
  const text = <ReadonlyContent content={section.body} attachments={attachments} className="text-body break-words" />;
  if (section.kind === "options") return parseOptions(section.body).options.length > 0 ? <Options {...props} /> : text;
  if (section.kind === "sources") {
    const sources = parseSources(section.body);
    return sources.length > 0 ? <Sources sources={sources} /> : text;
  }
  if (section.kind === "code") {
    const files = parseCode(section.body);
    return files.length > 0 ? <Around {...props} section={section}><Files files={files} /></Around> : text;
  }
  if (section.kind === "diagram") {
    const boxes = parseDiagram(section.body);
    return boxes.length > 0 ? <Around {...props} section={section}><Diagram boxes={boxes} title={section.title} /></Around> : text;
  }
  if (section.kind === "criteria") {
    const criteria = parseCriteria(section.body);
    if (criteria.length === 0) return text;
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {criteria.map((c) => (
          <ViewLine key={c.number} icon={ListChecks}>
            <b className="mr-1.5 font-semibold tabular-nums">{c.number}</b>
            <span dir="auto">{c.text}</span>
          </ViewLine>
        ))}
      </div>
    );
  }
  if (section.kind === "unchecked") {
    const items = parseItems(section.body);
    if (items.length === 0) return text;
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {items.map((item, i) => (
          <ViewLine key={i} icon={CircleHelp} tone="warning">
            <ReadonlyContent content={item} className="text-label" />
          </ViewLine>
        ))}
      </div>
    );
  }
  return text;
}

/** Only a line that says what its source is gets another icon than a link's. */
const SOURCE_ICONS: Record<SourceType, IconComponent> = { doc: BookOpen, official: Building2, code: FileCode, issue: CircleDot };

/** Somebody else's words: plain text, with the site it opens written beside it. */
function Sources({ sources }: { sources: ReturnType<typeof parseSources> }) {
  const { t } = useT("dossier");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {sources.map((source, i) => {
        const host = source.url ? new URL(source.url).host : null;
        return (
          <ViewLine key={i} icon={source.type ? SOURCE_ICONS[source.type] : source.url ? Link2 : CircleHelp} note={source.note || undefined}>
            {source.type && <span className="sr-only">{t(($) => $.source[source.type!])} </span>}
            {source.url ? (
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                title={source.url}
                onClick={(event) => event.stopPropagation()}
                className="text-info hover:underline"
              >
                <bdi>{source.label}</bdi>
                {host && source.label !== source.url && <span className="ml-1.5 text-caption text-muted-foreground">{host}</span>}
                <ExternalLink aria-label={t(($) => $.view.opens_outside)} className="ml-1 inline size-3 align-[-0.1em]" />
              </a>
            ) : (
              <bdi>{source.label}</bdi>
            )}
          </ViewLine>
        );
      })}
    </div>
  );
}

/** What was written beside the list stays readable above it. */
function Around({ section, attachments, children }: SectionBodyProps & { children: React.ReactNode }) {
  const { around } = splitList(section.body);
  if (!around) return children;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ReadonlyContent content={around} attachments={attachments} className="text-body break-words" />
      {children}
    </div>
  );
}

function Files({ files }: { files: readonly CodeFile[] }) {
  const { t } = useT("dossier");
  return (
    <ul className="flex min-w-0 flex-col gap-2">
      {files.map((file, i) => (
        <li key={i} className="flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            <ViewLine icon={file.state === "change" || file.state === "create" ? Plus : Check} note={file.note ? <bdi>{file.note}</bdi> : undefined}>
              <code dir="ltr" className="font-mono break-all">{file.path}</code>
            </ViewLine>
          </div>
          {file.state && (
            <span className={cn("shrink-0 rounded-sm px-1.5 py-0.5 text-micro font-semibold", file.state === "exists" ? "bg-muted text-muted-foreground" : "bg-brand/15 text-brand")}>
              {t(($) => $.part[file.state!])}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Options({ issueId, section, attachments, readOnly }: SectionBodyProps) {
  const { t } = useT("dossier");
  const { body, change } = useSectionWriter(issueId, section);
  const { intro, options } = parseOptions(splitObjections(body).rest);
  const [choosing, setChoosing] = useState<number | null>(null);
  const settled = options.some((o) => o.chosen);
  const choose = (index: number, reason: string) => {
    const { title } = options[index]!;
    setChoosing(null);
    // Found again by its name: the options may have moved since.
    void change((text) => {
      const at = parseOptions(text).options.findIndex((o) => o.title === title);
      return at < 0 ? text : chooseOption(text, at, reason);
    });
  };
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {intro && <ReadonlyContent content={intro} attachments={attachments} className="text-body" />}
      <div className="grid gap-3 @lg/view:grid-cols-2 @3xl/view:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
        {options.map((option, i) => (
          <article
            key={`${i}:${option.title}`}
            aria-label={option.title}
            className={cn("flex min-w-0 flex-col gap-2 rounded-lg border px-4 py-3", option.chosen && "border-success/60 bg-success/5", settled && !option.chosen && "text-muted-foreground")}
          >
            <h4 className="flex min-w-0 items-start gap-2 text-body font-semibold">
              <span dir="auto" className="min-w-0 flex-1 break-words">{option.title}</span>
              {option.chosen && (
                <span className="flex shrink-0 items-center gap-1 text-caption text-success">
                  <Check aria-hidden className="size-3.5" />
                  {t(($) => $.options.chosen)}
                </span>
              )}
            </h4>
            {option.body && <ReadonlyContent content={option.body} attachments={attachments} className="text-label" />}
            {option.chosen && option.reason && (
              <p dir="auto" className="border-l-2 border-success/60 pl-2.5 text-label break-words whitespace-pre-wrap">{option.reason}</p>
            )}
            {!readOnly &&
              (choosing === i ? (
                <ChooseReason option={option} onCancel={() => setChoosing(null)} onChoose={(reason) => choose(i, reason)} />
              ) : (
                !option.chosen && (
                  <Button variant="outline" size="xs" className="mt-auto self-start" onClick={() => setChoosing(i)}>
                    {t(($) => (settled ? $.options.choose_instead : $.options.choose))}
                  </Button>
                )
              ))}
          </article>
        ))}
      </div>
    </div>
  );
}

function ChooseReason({ option, onCancel, onChoose }: { option: DossierOption; onCancel: () => void; onChoose: (reason: string) => void }) {
  const { t } = useT("dossier");
  const id = useId();
  const [reason, setReason] = useState("");
  const say = () => reason.trim() && onChoose(reason.trim());
  return (
    <div className="mt-auto flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className="text-caption font-medium">{t(($) => $.options.why, { name: option.title })}</label>
      <Textarea
        id={id}
        autoFocus
        dir="auto"
        rows={2}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        onKeyDown={(event) => {
          if (isImeComposing(event)) return;
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            say();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          }
        }}
      />
      <div className="flex gap-2">
        <Button size="xs" disabled={!reason.trim()} onClick={say}>{t(($) => $.options.confirm)}</Button>
        <Button size="xs" variant="ghost" onClick={onCancel}>{t(($) => $.view.cancel)}</Button>
      </div>
    </div>
  );
}

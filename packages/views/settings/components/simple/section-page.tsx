"use client";

/**
 * One section: its blocks in order of use. An address may name a block and a
 * line in it; the block is opened if folded, and the line is brought into view.
 */

import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { prefersReducedMotion } from "@multica/core/appearance";
import { ChevronLeft, ChevronRight } from "@multica/ui/icons";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@multica/ui/components/ui/collapsible";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { AppLink } from "../../../navigation";
import { SETTINGS_ANCHOR_ATTR } from "../settings-layout";
import { SettingsBlockContext, type SettingsBlock } from "./block-context";
import { BlockContent, blockShape, type DevicePage } from "./block-content";
import type { BlockDef, SectionId, SettingsState } from "./sections";
import { useRevealLine } from "./use-reveal-line";
import { useSectionTitle } from "./use-section-title";

/** Blocks named by their page's own name, where their parts say less than that. */
const TITLED_BY_PAGE: ReadonlySet<string> = new Set([
  "members",
  "billing",
  "taxonomy",
  "quick-actions",
  "tickets",
  "mcp",
  "plugins",
  "channels",
  "daemon",
  "browser",
  "terminals",
  "running-apps",
  "voice",
  "chat-runs",
  "pull-requests",
  "security",
  "developer-access",
  "storage",
  "updates",
]);

function Block({
  block,
  state,
  devicePages,
  accountEnd,
  title,
  hint,
  open,
  onOpenChange,
}: {
  block: BlockDef;
  state: SettingsState;
  devicePages: readonly DevicePage[];
  accountEnd: HTMLElement | null;
  title: string | null;
  /** What a folded block holds, said on its closed line. */
  hint: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const client = useContext(QueryClientContext);
  const value: SettingsBlock = {
    ...blockShape(block.id, state, accountEnd),
    busy: () => !!client?.isMutating(),
    slot,
    setSlot,
  };
  const content = (
    <SettingsBlockContext.Provider value={value}>
      <BlockContent block={block} state={state} devicePages={devicePages} />
    </SettingsBlockContext.Provider>
  );

  if (block.fold) {
    return (
      <div data-settings-block={block.id} className="border-b border-surface-border">
        <Collapsible open={open} onOpenChange={onOpenChange}>
          <h3>
            <CollapsibleTrigger className="group flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md py-3 text-left text-body font-medium text-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring">
              <ChevronRight
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-ui-out group-data-panel-open:rotate-90 motion-reduce:transition-none"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{title}</span>
                {hint ? (
                  <span className="block truncate text-caption font-normal leading-4 text-muted-foreground">{hint}</span>
                ) : null}
              </span>
            </CollapsibleTrigger>
          </h3>
          <CollapsibleContent>
            <div className="pb-5 pt-1">{content}</div>
          </CollapsibleContent>
        </Collapsible>
      </div>
    );
  }

  return (
    <div data-settings-block={block.id} className="min-w-0 space-y-3 empty:hidden">
      {title ? <h3 className="text-title-sm font-semibold text-foreground">{title}</h3> : null}
      {content}
    </div>
  );
}

export function SectionPage({
  section,
  blocks,
  state,
  devicePages,
  pageLabel,
  arrival,
  anchor,
  studioPage,
  sectionHref,
}: {
  section: SectionId;
  /** The section's blocks, those the person can see. */
  blocks: readonly BlockDef[];
  state: SettingsState;
  devicePages: readonly DevicePage[];
  /** The name of a page of before. */
  pageLabel: (page: string) => string | undefined;
  /** The block the address points at. */
  arrival: string | null;
  anchor: string | null;
  /** The Studio frame shows some blocks on a page of their own, which leads back to the section. */
  studioPage?: string | null;
  sectionHref?: string;
}) {
  const { t } = useT("settings");
  const sectionTitle = useSectionTitle();
  const root = useRef<HTMLDivElement>(null);
  const [accountEnd, setAccountEnd] = useState<HTMLElement | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(arrival ? [arrival] : []));
  const toggle = (id: string, open: boolean) =>
    setOpened((was) => {
      const next = new Set(was);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  // A new address opens its block; the others stay as the person left them.
  useEffect(() => {
    if (arrival) setOpened((was) => (was.has(arrival) ? was : new Set([...was, arrival])));
  }, [arrival, anchor]);

  useRevealLine(root, {
    block: arrival,
    // The first block of a section is already in view.
    atTop: arrival === blocks[0]?.id,
    anchor,
    anchorAttribute: SETTINGS_ANCHOR_ATTR,
    smooth: !prefersReducedMotion(),
  });

  const titleOf = (block: BlockDef): string | null => {
    switch (block.id) {
      case "thresholds":
        return t(($) => $.sections.block.thresholds);
      case "step-library":
        return t(($) => $.sections.block.step_library);
      case "classic":
        return t(($) => $.sections.block.classic);
      case "danger":
        return t(($) => $.sections.block.danger);
      default:
        // A page of one block already has its name.
        if (studioPage && studioPage === block.page) return null;
        return block.fold || TITLED_BY_PAGE.has(block.id) || block.id.startsWith("extra-")
          ? (pageLabel(block.page) ?? null)
          : null;
    }
  };

  const hintOf = (block: BlockDef): string | null => {
    switch (block.id) {
      case "thresholds":
        return t(($) => $.sections.hint.thresholds);
      case "step-library":
        return t(($) => $.sections.hint.step_library);
      case "chat-runs":
        return t(($) => $.sections.hint.chat_runs);
      case "pull-requests":
        return t(($) => $.sections.hint.pull_requests);
      case "security":
        return t(($) => $.sections.hint.security);
      case "developer-access":
        return t(($) => $.sections.hint.developer_access);
      case "storage":
        return t(($) => $.sections.hint.storage);
      case "updates":
        return t(($) => $.sections.hint.updates);
      case "classic":
        return t(($) => $.sections.hint.classic);
      case "danger":
        return t(($) => $.sections.hint.danger);
      default:
        return null;
    }
  };

  const draw = (list: readonly BlockDef[]): ReactNode =>
    list.map((block) => (
      <Block
        key={block.id}
        block={block}
        state={state}
        devicePages={devicePages}
        accountEnd={accountEnd}
        title={titleOf(block)}
        hint={hintOf(block)}
        open={opened.has(block.id)}
        onOpenChange={(open) => toggle(block.id, open)}
      />
    ));

  const plain = blocks.filter((block) => !block.fold);
  const folded = blocks.filter((block) => block.fold);

  return (
    <div ref={root} data-settings-section={section}>
      {state.studio ? (
        <div>
          {studioPage && sectionHref ? (
            <AppLink href={sectionHref} className="mb-1 inline-flex items-center gap-1 rounded-md text-label text-muted-foreground outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring">
              <ChevronLeft aria-hidden className="size-3.5" />
              {sectionTitle(section)}
            </AppLink>
          ) : null}
          <h2 className="text-title-lg font-semibold text-foreground">
            {studioPage === "labels"
              ? t(($) => $.sections.studio.labels)
              : studioPage
                ? pageLabel(studioPage)
                : sectionTitle(section)}
          </h2>
          {section === "tasks" && !studioPage ? (
            <p className="mt-0.5 text-body text-muted-foreground">{t(($) => $.sections.studio.subtitle)}</p>
          ) : null}
        </div>
      ) : (
        <h2 className="font-heading text-display-sm font-medium tracking-tight text-foreground">
          {sectionTitle(section)}
        </h2>
      )}
      <div className={cn(state.studio ? "mt-5.5 space-y-5.5" : "mt-6 space-y-9", !plain.length && "hidden")}>
        {draw(plain)}
        {section === "you" ? (
          <div ref={setAccountEnd} data-settings-block="account" className="empty:hidden" />
        ) : null}
      </div>
      {folded.length ? (
        <div className={cn("border-t border-surface-border", plain.length ? "mt-9" : "mt-5")}>{draw(folded)}</div>
      ) : null}
    </div>
  );
}

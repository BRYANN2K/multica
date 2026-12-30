"use client";

import type { IssueMetadata, IssueStatus } from "@multica/core/types";
import { Link2 } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { StatusIcon } from "../../issues/components/status-icon";
import { useWindowHost } from "../../window";
import { useBlockIssue } from "../panel-context";
import { usePanelTickets, type UsePanelTickets } from "../panel-tickets";
import { BlockFrame, ROW_BUTTON, type BlockProps } from "./frame";

const KEY = /^(linear|github|jira)\./;

/** `ABC-12` or `shop#12`, read from the address. */
function shortName(url: string): string {
  const github = /github\.com\/[\w.-]+\/([\w.-]+)\/(?:issues|pull)\/(\d+)/.exec(url);
  if (github) return `${github[1]}#${github[2]}`;
  return /\/(?:issue|browse)\/([A-Za-z][A-Za-z0-9_]*-\d+)/.exec(url)?.[1]?.toUpperCase() ?? url;
}

/** The issues of other trackers linked to a task: one metadata key each, its address as value. */
export function linkedIssues(metadata: IssueMetadata | undefined): { key: string; provider: string; url: string }[] {
  return Object.entries(metadata ?? {}).flatMap(([key, value]) => {
    const provider = KEY.exec(key)?.[1];
    return provider && typeof value === "string" && value.startsWith("https://") ? [{ key, provider, url: value }] : [];
  });
}

interface Row {
  key: string;
  url: string;
  title?: string;
  state?: { name: string; kind: IssueStatus };
  provider: string;
}

function Rows({ block, rows }: BlockProps & { rows: Row[] }) {
  const { t } = useT("panel");
  const host = useWindowHost();
  if (rows.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.linked)} icon={Link2}>
      {rows.map(({ key, url, title, state, provider }) => (
        <button
          key={key}
          type="button"
          title={title}
          className={ROW_BUTTON}
          onClick={() => (host ? host.open({ kind: "link", url }) : void window.open(url, "_blank", "noopener"))}
        >
          <span className={title ? "shrink-0 text-muted-foreground tabular-nums" : "min-w-0 flex-1 truncate tabular-nums"}>{shortName(url)}</span>
          {title ? <span className="min-w-0 flex-1 truncate">{title}</span> : null}
          {state ? (
            <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
              <StatusIcon status={state.kind} className="size-3.5" />
              {state.name}
            </span>
          ) : (
            <span className="shrink-0 text-muted-foreground">{t(($) => $.linked[provider === "github" ? "github" : provider === "jira" ? "jira" : "linear"])}</span>
          )}
        </button>
      ))}
    </BlockFrame>
  );
}

function Tracked({ block, issueId, useTickets }: BlockProps & { issueId: string; useTickets: UsePanelTickets }) {
  const rows = useTickets(issueId).tickets.map(({ key, url, ticket }) => ({
    key,
    url,
    title: ticket?.title,
    state: ticket?.state,
    provider: KEY.exec(key)?.[1] ?? "",
  }));
  return <Rows block={block} rows={rows} />;
}

export function LinkedBlock({ block }: BlockProps) {
  const issue = useBlockIssue(block);
  const useTickets = usePanelTickets();
  if (!issue) return null;
  return useTickets ? (
    <Tracked block={block} issueId={issue.id} useTickets={useTickets} />
  ) : (
    <Rows block={block} rows={linkedIssues(issue.metadata)} />
  );
}

"use client";

import { useQuery } from "@tanstack/react-query";
import { chatMessagesOptions, chatWakeupsOptions } from "@multica/core/chat/queries";
import { pullRequestKey, repoOf, type ChatPullRequest } from "@multica/core/chat/pull-requests";
import { issuePullRequestsOptions } from "@multica/core/github/queries";
import type { GitHubPullRequest } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { GitPullRequest } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useDiscussionPulls } from "../../chat/components/discussion/discussion-pulls";
import { PullWatch } from "../../chat/components/discussion/pull-watch";
import { useT } from "../../i18n";
import { useWindowHost } from "../../window";
import { usePanelContext, useBlockIssueId, useBlockSessionId } from "../panel-context";
import { BlockFrame, ROW, type BlockProps } from "./frame";

const SQUARES = 30;
const isOpen = (pull: GitHubPullRequest) => pull.state === "open" || pull.state === "draft";

/** One square for each check, the red ones first. */
function Checks({ pull }: { pull: GitHubPullRequest }) {
  const { t } = useT("panel");
  const failed = pull.checks_failed ?? 0;
  const running = pull.checks_running ?? 0;
  const passed = pull.checks_passed ?? 0;
  if (failed + running + passed === 0) return null;
  const squares = [
    ...Array<string>(failed).fill("bg-destructive"),
    ...Array<string>(running).fill("bg-brand"),
    ...Array<string>(passed).fill("bg-success"),
  ].slice(0, SQUARES);
  const said = [
    failed > 0 && t(($) => $.pull.failed, { count: failed }),
    running > 0 && t(($) => $.pull.running, { count: running }),
    passed > 0 && t(($) => $.pull.passed, { count: passed }),
  ].filter(Boolean);
  return (
    <>
      <div aria-hidden className="mt-2 flex flex-wrap gap-1">
        {squares.map((color, index) => (
          <span key={index} className={cn("size-2 rounded-xs", color)} />
        ))}
      </div>
      <p className="mt-1 text-caption text-muted-foreground">{said.join(", ")}</p>
    </>
  );
}

function PullHead({ pull, number, issueId }: { pull: GitHubPullRequest | null; number: number; issueId: string | null }) {
  const { t } = useT("panel");
  const host = useWindowHost();
  const review = () => {
    if (host && issueId) host.open({ kind: "review", issueId });
    else if (pull) window.open(pull.html_url, "_blank", "noopener");
  };
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-body font-semibold tabular-nums" title={pull?.title}>
        #{number}
        {pull && !isOpen(pull) ? (
          <span className="ml-2 text-caption font-normal text-muted-foreground">{t(($) => $.pull.state[pull.state === "merged" ? "merged" : "closed"])}</span>
        ) : null}
      </span>
      {(pull || issueId) && (
        <Button size="xs" variant="secondary" onClick={review}>
          {t(($) => $.pull.review)}
        </Button>
      )}
    </div>
  );
}

function IssuePulls({ block, issueId }: BlockProps & { issueId: string }) {
  const { t } = useT("panel");
  const { data } = useQuery(issuePullRequestsOptions(issueId));
  const all = data?.pull_requests ?? [];
  const open = all.filter(isOpen);
  const pulls = open.length > 0 ? open : all.slice(0, 1);
  if (pulls.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.pull_requests)} icon={GitPullRequest}>
      <div className="flex flex-col gap-3">
        {pulls.map((pull) => (
          <div key={pull.id}>
            <PullHead pull={pull} number={pull.number} issueId={issueId} />
            <Checks pull={pull} />
          </div>
        ))}
      </div>
    </BlockFrame>
  );
}

function ChatPulls({ block, sessionId }: BlockProps & { sessionId: string }) {
  const { t } = useT("panel");
  const { agent, say } = usePanelContext();
  const { data: messages = [] } = useQuery(chatMessagesOptions(sessionId));
  const pulls = useDiscussionPulls(sessionId, messages);
  const { data: wakeups = [] } = useQuery(chatWakeupsOptions(sessionId));
  if (pulls.length === 0) return null;
  return (
    <BlockFrame block={block} title={t(($) => $.block.pull_requests)} icon={GitPullRequest}>
      <div className="flex flex-col gap-3">
        {pulls.map((pull: ChatPullRequest) => (
          <div key={pullRequestKey(pull)}>
            <PullHead pull={pull.pull_request} number={pull.number} issueId={null} />
            {pull.pull_request && <Checks pull={pull.pull_request} />}
            {pull.pull_request && isOpen(pull.pull_request) && agent ? (
              <div className={cn(ROW, "mt-2 block text-muted-foreground")}>
                <PullWatch
                  pull={pull}
                  sessionId={sessionId}
                  agent={agent.name}
                  wakeups={wakeups}
                  say={(text) => void say(text)}
                  what={{ repo: repoOf(pull), number: pull.number, sha: pull.head_sha }}
                  canMerge={false}
                />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </BlockFrame>
  );
}

export function PullRequestsBlock({ block }: BlockProps) {
  const issueId = useBlockIssueId(block);
  const sessionId = useBlockSessionId(block);
  if (issueId) return <IssuePulls block={block} issueId={issueId} />;
  return sessionId ? <ChatPulls block={block} sessionId={sessionId} /> : null;
}

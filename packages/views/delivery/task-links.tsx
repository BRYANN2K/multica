"use client";

/** What a task came from and what came out of it, each with the contract it left with. */

import { useQuery } from "@tanstack/react-query";
import { issueLinksOptions, issueVersionOptions } from "@multica/core/delivery/queries";
import type { Contract, IssueLink, LinkIssue, LinkStudio } from "@multica/core/delivery/types";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import type { Issue } from "@multica/core/types";
import { useActorName } from "@multica/core/workspace/hooks";
import { TriangleAlert } from "@multica/ui/icons";
import { useT, useTimeAgo } from "../i18n";
import { AppLink } from "../navigation";

const studioName = (studio: LinkStudio | null) => studio?.name || studio?.workflow_name || "";

export function TaskLinks({ issue }: { issue: Issue }) {
  const { t } = useT("delivery");
  const wsId = useWorkspaceId();
  const { data: links } = useQuery(issueLinksOptions(wsId, issue.id));
  const { data: version } = useQuery({ ...issueVersionOptions(wsId, issue.id), enabled: !!links?.supported });
  if (!links?.supported) return null;
  // A version lists its tasks itself, and they name it below.
  const from = links.came_from.filter((link) => link.kind !== "version");
  const out = links.came_out.filter((link) => link.kind !== "version");
  const taken = version?.included_in ?? [];
  if (from.length + out.length + taken.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {from.length > 0 && <Group title={t(($) => $.links.from)} links={from} task={(link) => link.source} studio={(link) => link.from_studio} />}
      {out.length > 0 && <Group title={t(($) => $.links.out)} links={out} task={(link) => link.target} studio={(link) => link.to_studio} />}
      {taken.length > 0 && (
        <section aria-label={t(($) => $.links.versions)} className="flex flex-col gap-1">
          <h4 className="text-caption font-medium text-muted-foreground">{t(($) => $.links.versions)}</h4>
          {taken.map((task) => (
            <TaskLine key={task.id} task={task} />
          ))}
        </section>
      )}
    </div>
  );
}

function TaskLine({ task }: { task: LinkIssue }) {
  const paths = useWorkspacePaths();
  return (
    <AppLink href={paths.issueDetail(issueRouteRef(task))} className="min-w-0 truncate text-label hover:underline">
      <span className="mr-1.5 text-muted-foreground tabular-nums">{task.identifier}</span>
      <bdi>{task.title}</bdi>
    </AppLink>
  );
}

function Group({
  title,
  links,
  task,
  studio,
}: {
  title: string;
  links: readonly IssueLink[];
  task: (link: IssueLink) => LinkIssue | null;
  studio: (link: IssueLink) => LinkStudio | null;
}) {
  const { t } = useT("delivery");
  const timeAgo = useTimeAgo();
  const { getActorName } = useActorName();
  return (
    <section aria-label={title} className="flex flex-col gap-1.5">
      <h4 className="text-caption font-medium text-muted-foreground">{title}</h4>
      {links.map((link) => {
        const linked = task(link);
        const who = link.actor_id && (link.actor_type === "member" || link.actor_type === "agent") ? getActorName(link.actor_type, link.actor_id) : "";
        return (
          <div key={link.id} data-link={link.kind} className="flex min-w-0 flex-col gap-0.5">
            {linked ? <TaskLine task={linked} /> : <p className="text-label text-muted-foreground">{t(($) => $.links.gone)}</p>}
            <p className="text-caption text-muted-foreground">{[studioName(studio(link)), who, timeAgo(link.created_at)].filter(Boolean).join(" · ")}</p>
            {link.question && (
              <p dir="auto" className="text-label break-words whitespace-pre-wrap">
                {link.question}
              </p>
            )}
            {link.contract && <ContractLines contract={link.contract} />}
          </div>
        );
      })}
    </section>
  );
}

/** What nobody had settled when the task left, in the words and under the names it had there. */
function ContestedLines({ contested }: { contested: Contract["contested"] }) {
  const { t } = useT("dossier");
  if (contested.length === 0) return null;
  return (
    <div data-slot="contested" className="flex min-w-0 items-start gap-2 text-caption">
      <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warning" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-warning">{t(($) => $.pass.contested)}</p>
        <ul>
          {contested.map((c, i) => (
            <li key={i} dir="auto" className="break-words">{t(($) => $.pass.contested_by, { section: c.section, name: c.by, text: c.text })}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Over the work of the studio that received the task: what it was handed while still contested. */
export function ReceivedContested({ issue }: { issue: Issue }) {
  const { data: links } = useQuery(issueLinksOptions(useWorkspaceId(), issue.id));
  const contested = (links?.came_from ?? []).flatMap((link) => (link.kind === "passed" ? (link.contract?.contested ?? []) : []));
  if (contested.length === 0) return null;
  return (
    <div role="status" className="max-h-28 shrink-0 overflow-y-auto border-b border-warning/30 bg-warning/5 px-5.5 py-2">
      <ContestedLines contested={contested} />
    </div>
  );
}

const RESULT = { pass: "held", fail: "not_held" } as const;

function ContractLines({ contract }: { contract: Contract }) {
  const { t } = useT("delivery");
  const lists = [
    { title: t(($) => $.links.decided), lines: contract.decided },
    ...contract.fields.map((field) => ({ title: field.name, lines: [field.value] })),
    { title: t(($) => $.links.not_checked), lines: contract.not_checked },
  ].filter((list) => list.lines.length > 0);
  const folded = contract.criteria.length + lists.length + contract.links.length > 0;
  return (
    <>
      {/* Not folded: whoever receives the task has to settle it. */}
      {contract.contested.length > 0 && (
        <div className="rounded-md bg-warning/10 px-3 py-2"><ContestedLines contested={contract.contested} /></div>
      )}
      {folded && (
        <details className="text-caption">
          <summary className="cursor-pointer text-muted-foreground">{t(($) => $.pass.contract)}</summary>
          <div className="mt-1.5 flex flex-col gap-2 rounded-md border p-3">
            {contract.criteria.length > 0 && (
              <ul aria-label={t(($) => $.pass.criteria)} className="flex flex-col gap-1">
                {contract.criteria.map((c) => (
                  <li key={c.number} className="flex min-w-0 gap-2">
                    <span className="shrink-0 font-medium tabular-nums">{c.number}</span>
                    <span dir="auto" className="min-w-0 flex-1 break-words">{c.text}</span>
                    <span className="shrink-0 text-muted-foreground">{t(($) => $.pass[RESULT[c.result as keyof typeof RESULT] ?? "unverified"])}</span>
                  </li>
                ))}
              </ul>
            )}
            {lists.map((list, i) => (
              <div key={i}>
                <p className="font-medium text-muted-foreground">{list.title}</p>
                {list.lines.map((line, j) => (
                  <p key={j} dir="auto" className="break-words whitespace-pre-wrap">{line}</p>
                ))}
              </div>
            ))}
            {contract.links.map((link) => (
              <a key={link.url} href={link.url} target="_blank" rel="noreferrer noopener" className="truncate hover:underline">
                {link.label || link.url}
              </a>
            ))}
          </div>
        </details>
      )}
    </>
  );
}

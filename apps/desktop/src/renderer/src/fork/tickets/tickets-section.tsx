// The Tickets section of an issue: what it covers in Linear, GitHub or Jira,
// and how far each one is.

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@multica/views/common/use-debounced-value";
import type { GitHubPullRequest } from "@multica/core/types";
import { isImeComposing } from "@multica/core/utils";
import { MoreHorizontal, Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { Input } from "@multica/ui/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { cn } from "@multica/ui/lib/utils";
import { IssueSidebarCollapsible, IssueSidebarSectionHeader } from "@multica/views/issues/components";
import type { ForkTicketRef } from "@shared/fork-tickets";
import { pullKey } from "../shared/issue-pulls";
import { openLink, openReview } from "../shared/open-tab";
import { StateMenu, TicketCard, TicketStateIcon } from "./ticket-card";
import { TicketLogo } from "./ticket-logo";
import { parseTicket, ticketKey } from "./ticket-model";
import { reasonOf, ticketSearchOptions, useConnectLinear } from "./ticket-queries";
import { useIssueTickets, type IssueTicket } from "./use-issue-tickets";

const LINEAR_KEYS = "https://linear.app/settings/account/security";

/** On GitHub the repository matters more than its owner. */
const shortTicket = ({ provider, id }: ForkTicketRef) => (provider === "github" ? id.replace(/^[^/]+\//, "") : id);

const isSettled = ({ ticket }: IssueTicket) => ticket?.state.kind === "done" || ticket?.state.kind === "cancelled";

function PullLink({ issueId, pr }: { issueId: string; pr: GitHubPullRequest }) {
  const color =
    pr.state === "merged"
      ? "text-pr-merged-text dark:text-pr-merged-dark"
      : pr.state === "closed"
        ? "text-muted-foreground"
        : "text-success";
  return (
    <button
      type="button"
      title={`Review ${pr.title}`}
      onClick={() => openReview(issueId, { pull: pullKey(pr) })}
      className={cn(
        "shrink-0 rounded-xs px-1 text-caption tabular-nums outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring",
        color,
      )}
    >
      #{pr.number}
    </button>
  );
}

function TicketRow({ issueId, item, onUnlink }: { issueId: string; item: IssueTicket; onUnlink: () => void }) {
  const [open, setOpen] = useState(false);
  const { ticket, pr } = item;
  const text = (
    <>
      <TicketLogo provider={item.provider} />
      <span className="shrink-0 text-caption text-muted-foreground tabular-nums">{shortTicket(item)}</span>
      <span className={cn("min-w-0 truncate", isSettled(item) && "text-muted-foreground")}>{ticket?.title}</span>
    </>
  );
  const row =
    "flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-label outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
  return (
    <li className="flex items-center gap-1 rounded-md pr-1 hover:bg-accent/50">
      {ticket ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<button type="button" title={ticket.title} className={row} />}>{text}</PopoverTrigger>
          <PopoverContent align="end" className="w-96 gap-0 p-0">
            <TicketCard
              ticket={ticket}
              onUnlink={() => {
                setOpen(false);
                onUnlink();
              }}
            />
          </PopoverContent>
        </Popover>
      ) : (
        <button type="button" title={item.url} onClick={() => openLink({ url: item.url })} className={row}>
          {text}
        </button>
      )}
      {ticket ? (
        <StateMenu
          ticket={ticket}
          trigger={
            <Button
              variant="ghost"
              size="xs"
              title={ticket.state.name}
              aria-label={`Status of ${item.id}: ${ticket.state.name}`}
              className="shrink-0 px-1 font-normal text-muted-foreground"
            >
              <TicketStateIcon state={ticket.state} />
              {isSettled(item) ? null : ticket.state.name}
            </Button>
          }
        />
      ) : null}
      {pr ? <PullLink issueId={issueId} pr={pr} /> : null}
    </li>
  );
}

/** Tickets the text names. Naming one is not covering it, so the person says which. */
function Suggested({ tickets, onLink }: { tickets: IssueTicket[]; onLink: (tickets: IssueTicket[]) => void }) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setChosen((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return (
    <div className="mx-2 mt-1 rounded-md border px-2 py-1.5">
      <p className="text-caption">{tickets.length} more in the text</p>
      <div className="flex items-center gap-2">
        <span className="min-w-0 truncate text-caption text-muted-foreground">{tickets.map(shortTicket).join(", ")}</span>
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            setChosen(new Set());
          }}
        >
          <PopoverTrigger render={<Button variant="secondary" size="xs" className="ml-auto" />}>Choose</PopoverTrigger>
          <PopoverContent align="end" className="w-96 gap-0 p-0">
            <ul className="max-h-80 overflow-y-auto p-1">
              {tickets.map((item) => (
                <li key={item.key}>
                  <label className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-label hover:bg-accent/50">
                    <Checkbox checked={chosen.has(item.key)} onCheckedChange={() => toggle(item.key)} />
                    <TicketLogo provider={item.provider} />
                    <span className="shrink-0 text-caption text-muted-foreground tabular-nums">{shortTicket(item)}</span>
                    <span className="min-w-0 flex-1 truncate" title={item.ticket?.title}>
                      {item.ticket?.title}
                    </span>
                    {item.ticket ? <TicketStateIcon state={item.ticket.state} /> : null}
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex justify-end gap-1 border-t p-2">
              <Button variant="ghost" size="xs" onClick={() => setChosen(new Set(tickets.map(({ key }) => key)))}>
                Select all
              </Button>
              <Button
                size="xs"
                disabled={chosen.size === 0}
                onClick={() => {
                  onLink(tickets.filter(({ key }) => chosen.has(key)));
                  setOpen(false);
                }}
              >
                Link {chosen.size || ""}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

function ConnectLinear() {
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const connect = useConnectLinear();
  return (
    <div className="mx-2 mt-1 flex items-center gap-2 rounded-md border px-2 py-1.5 text-caption">
      <TicketLogo provider="linear" />
      <span className="min-w-0 truncate">This issue names Linear tickets</span>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setKey("");
          connect.reset();
        }}
      >
        <PopoverTrigger render={<Button variant="secondary" size="xs" className="ml-auto" />}>Connect</PopoverTrigger>
        <PopoverContent align="end" className="w-80">
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (key.trim() && !connect.isPending) connect.mutate(key, { onSuccess: () => setOpen(false) });
            }}
          >
            <label htmlFor="linear-key" className="text-caption font-medium">
              Linear API key
            </label>
            <Input
              id="linear-key"
              type="password"
              autoComplete="off"
              autoFocus
              value={key}
              onChange={(event) => setKey(event.target.value)}
              aria-invalid={connect.isError || undefined}
            />
            <p className={cn("text-caption", connect.isError ? "text-destructive" : "text-muted-foreground")} role={connect.isError ? "alert" : undefined}>
              {connect.isError ? reasonOf(connect.error) : "Kept encrypted on this Mac. Agents do not get it."}
            </p>
            <div className="flex justify-between">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  setOpen(false);
                  openLink({ url: LINEAR_KEYS });
                }}
              >
                Create a key
              </Button>
              <Button type="submit" size="xs" disabled={!key.trim() || connect.isPending}>
                Connect
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function TicketsSection({ issueId }: { issueId: string }) {
  const { tickets, suggested, accounts, errors, needsLinear, link, unlink } = useIssueTickets(issueId);
  const connect = useConnectLinear();
  const [open, setOpen] = useState(true);
  const [adding, setAdding] = useState(false);
  const hasContent = tickets.length > 0 || suggested.length > 0 || needsLinear || adding;
  const known = tickets.filter(({ ticket }) => ticket);
  const done = known.filter(isSettled).length;

  return (
    <section className="[&:not(:last-child)]:mb-4">
      <IssueSidebarSectionHeader
        title="Tickets"
        open={open}
        onOpenChange={setOpen}
        count={tickets.length}
        collapsible={hasContent}
        status={
          known.length > 1 ? (
            <span className="shrink-0 rounded-full bg-muted px-2 text-micro text-muted-foreground tabular-nums">
              {done}/{known.length} done
            </span>
          ) : null
        }
        actions={
          <>
            <IconButton
              size="icon-xs"
              label="Link a ticket"
              onClick={() => {
                setOpen(true);
                setAdding(true);
              }}
            >
              <Plus />
            </IconButton>
            {accounts?.linear ? (
              <DropdownMenu>
                <DropdownMenuTrigger render={<IconButton size="icon-xs" label="Ticket settings" />}>
                  <MoreHorizontal />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-max">
                  <DropdownMenuItem onClick={() => connect.mutate("")}>
                    Disconnect Linear ({accounts.linear.name})
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />
      <IssueSidebarCollapsible open={open && hasContent}>
        <ul className="px-2">
          {tickets.map((item) => (
            <TicketRow key={item.key} issueId={issueId} item={item} onUnlink={() => unlink(item)} />
          ))}
        </ul>
        {errors.map((error) => (
          <p key={error} role="alert" className="px-4 py-1 text-caption text-muted-foreground">
            {error}
          </p>
        ))}
        {suggested.length > 0 ? <Suggested tickets={suggested} onLink={(chosen) => chosen.forEach(link)} /> : null}
        {needsLinear ? <ConnectLinear /> : null}
        {tickets.length > 0 || adding ? (
          <AddTicket
            linear={Boolean(accounts?.linear)}
            focus={adding}
            onClose={() => setAdding(false)}
            onLink={(ticket) => link({ key: ticketKey(ticket), url: ticket.url })}
          />
        ) : null}
      </IssueSidebarCollapsible>
    </section>
  );
}

function AddTicket({
  linear,
  focus,
  onLink,
  onClose,
}: {
  linear: boolean;
  focus: boolean;
  onLink: (ticket: ForkTicketRef & { url: string }) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const typed = parseTicket(text);
  const query = useDebouncedValue(text.trim(), 300);
  const { data: matches = [] } = useQuery(ticketSearchOptions(query, linear && !typed));
  const shown = typed || text.trim().length < 3 ? [] : matches;

  const finish = (ticket: ForkTicketRef & { url: string }) => {
    onLink(ticket);
    setText("");
    setError("");
    onClose();
  };
  const submit = async () => {
    if (busy || !text.trim()) return;
    if (!typed) return setError("Paste the link of a ticket, or type its number");
    if ("url" in typed) return finish(typed);
    // A number alone needs its tracker, to know the ticket and its address.
    setBusy(true);
    try {
      const { tickets, errors } = await window.desktopAPI.forkWorkbench.tickets.read([typed]);
      if (tickets[0]) return finish(tickets[0]);
      setError(errors[typed.provider] ?? (typed.provider === "linear" && !linear ? "Connect Linear, or paste its link" : `${typed.id} was not found`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="px-2 pt-1"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Input
        key={focus ? "asked" : "idle"}
        autoFocus={focus}
        aria-label="Link a ticket"
        placeholder={linear ? "Paste a link, or type a number or words" : "Paste a link"}
        spellCheck={false}
        autoComplete="off"
        value={text}
        aria-invalid={error ? true : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setError("");
        }}
        onBlur={() => text || onClose()}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || isImeComposing(event)) return;
          setText("");
          onClose();
        }}
        className="h-7 text-label"
      />
      {error ? (
        <p role="alert" className="px-2 pt-1 text-caption text-destructive">
          {error}
        </p>
      ) : null}
      {shown.length > 0 ? (
        <ul className="pt-1">
          {shown.map((ticket) => (
            <li key={ticket.id}>
              <button
                type="button"
                // Before the field loses the focus and the list goes away.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => finish(ticket)}
                className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-label outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <TicketStateIcon state={ticket.state} />
                <span className="shrink-0 text-caption text-muted-foreground tabular-nums">{ticket.id}</span>
                <span className="truncate">{ticket.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}

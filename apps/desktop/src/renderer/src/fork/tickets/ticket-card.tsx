// A ticket, read and changed without leaving the issue.

import { useState, type ReactElement, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { isImeComposing } from "@multica/core/utils";
import { ArrowUpRight, ChevronLeft, Send, Unlink, User } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { IconButton } from "@multica/ui/components/common/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@multica/ui/components/ui/dropdown-menu";
import { cn } from "@multica/ui/lib/utils";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { ReadonlyContent } from "@multica/views/editor";
import { PriorityIcon } from "@multica/views/issues/components/priority-icon";
import { StatusIcon } from "@multica/views/issues/components/status-icon";
import { useT } from "@multica/views/i18n";
import {
  FORK_TICKET_PRIORITIES,
  type ForkTicket,
  type ForkTicketPriority,
  type ForkTicketState,
} from "@shared/fork-tickets";
import { followLink } from "../shared/open-tab";
import { Picker } from "../shared/picker";
import { ticketChoicesOptions, useCommentTicket, useUpdateTicket } from "./ticket-queries";
import { TicketLogo, trackerName } from "./ticket-logo";

const NOBODY = "nobody";

export function TicketStateIcon({ state }: { state: ForkTicketState }) {
  return <StatusIcon status={state.kind} className="size-3.5" />;
}

/** The states of the ticket's own tracker, asked for when the menu opens. */
export function StateMenu({ ticket, trigger }: { ticket: ForkTicket; trigger: ReactElement }) {
  const { t } = useT("workbench");
  const [open, setOpen] = useState(false);
  const choices = useQuery({ ...ticketChoicesOptions(ticket), enabled: open });
  const update = useUpdateTicket(ticket);
  const states = choices.data?.states ?? [ticket.state];
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuRadioGroup
          value={ticket.state.id}
          onValueChange={(stateId: string) => {
            const state = states.find(({ id }) => id === stateId);
            if (state && stateId !== ticket.state.id) update.mutate({ patch: { stateId }, shown: { state } });
          }}
        >
          {states.map((state) => (
            <DropdownMenuRadioItem key={state.id} value={state.id}>
              <TicketStateIcon state={state} />
              {state.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {choices.isPending ? <Hint>{t(($) => $.tickets.states_loading)}</Hint> : null}
        {choices.error ? <Hint>{t(($) => $.tickets.states_error)}</Hint> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const Hint = ({ children }: { children: ReactNode }) => (
  <p className="px-2 py-1 text-caption text-muted-foreground">{children}</p>
);

/** Its title, changed where it is read. */
export function TicketTitle({ ticket, className }: { ticket: ForkTicket; className?: string }) {
  const { t } = useT("workbench");
  const update = useUpdateTicket(ticket);
  const [title, setTitle] = useState<string | null>(null);
  const saveTitle = () => {
    const next = title?.trim();
    setTitle(null);
    if (next && next !== ticket.title) update.mutate({ patch: { title: next }, shown: { title: next } });
  };
  return (
    <textarea
      aria-label={t(($) => $.tickets.name)}
      rows={1}
      value={title ?? ticket.title}
      onChange={(event) => setTitle(event.target.value.replaceAll("\n", " "))}
      onBlur={saveTitle}
      onKeyDown={(event) => {
        if (isImeComposing(event)) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
        if (event.key === "Escape" && title !== null) {
          event.stopPropagation();
          setTitle(null);
        }
      }}
      className={cn(
        "mx-1 field-sizing-content resize-none rounded-md bg-transparent px-2 py-1 text-body font-medium outline-none hover:bg-accent/50 focus:bg-transparent focus:ring-2 focus:ring-ring",
        className,
      )}
    />
  );
}

/** Its state, its priority and whose it is. */
export function TicketFields({ ticket, className }: { ticket: ForkTicket; className?: string }) {
  const { t } = useT("workbench");
  const update = useUpdateTicket(ticket);
  const choices = useQuery(ticketChoicesOptions(ticket));
  const people = choices.data?.people ?? [];
  const { priority } = ticket;
  const priorityName = (level: ForkTicketPriority) => t(($) => $.tickets.priority[level]);
  return (
    <div className={cn("flex flex-wrap items-center gap-1 px-2 py-1", className)}>
      <StateMenu
        ticket={ticket}
        trigger={
          <Button variant="ghost" size="xs" aria-label={t(($) => $.tickets.status, { status: ticket.state.name })}>
            <TicketStateIcon state={ticket.state} />
            {ticket.state.name}
          </Button>
        }
      />
      {priority ? (
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="xs" aria-label={t(($) => $.tickets.priority_is, { priority: priorityName(priority) })}>
                <PriorityIcon priority={priority} />
                {priorityName(priority)}
              </Button>
            }
          />
          <DropdownMenuContent align="start" className="w-44">
            <DropdownMenuRadioGroup
              value={priority}
              onValueChange={(next: ForkTicketPriority) =>
                next !== priority && update.mutate({ patch: { priority: next }, shown: { priority: next } })
              }
            >
              {FORK_TICKET_PRIORITIES.map((item) => (
                <DropdownMenuRadioItem key={item} value={item}>
                  <PriorityIcon priority={item} />
                  {priorityName(item)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <Picker
        label={t(($) => $.tickets.assignee)}
        placeholder={t(($) => $.tickets.assign_to)}
        empty={choices.isPending ? t(($) => $.tickets.loading) : t(($) => $.tickets.nobody_found)}
        value={ticket.assignee?.id ?? NOBODY}
        trigger={
          <Button variant="ghost" size="xs" aria-label={t(($) => $.tickets.assignee_is, { name: ticket.assignee?.name ?? t(($) => $.tickets.unassigned) })}>
            <User />
            {ticket.assignee?.name ?? t(($) => $.tickets.unassigned)}
          </Button>
        }
        groups={[
          {
            items: [
              { value: NOBODY, label: t(($) => $.tickets.unassigned) },
              ...people.map(({ id, name }) => ({ value: id, label: name })),
            ],
          },
        ]}
        onPick={(id) => {
          const assignee = people.find((person) => person.id === id) ?? null;
          if (assignee?.id !== ticket.assignee?.id) {
            update.mutate({ patch: { assigneeId: assignee?.id ?? null }, shown: { assignee } });
          }
        }}
      />
    </div>
  );
}

export function TicketReply({ ticket, className }: { ticket: ForkTicket; className?: string }) {
  const { t } = useT("workbench");
  const comment = useCommentTicket(ticket);
  const [reply, setReply] = useState("");
  const send = () => {
    const body = reply.trim();
    if (body && !comment.isPending) comment.mutate(body, { onSuccess: () => setReply("") });
  };
  return (
    <form
      className={cn("flex items-end gap-2 border-t p-2", className)}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <Textarea
        aria-label={t(($) => $.tickets.comment_on, { ticket: ticket.id })}
        placeholder={t(($) => $.tickets.comment_on, { ticket: ticket.id })}
        rows={1}
        value={reply}
        onChange={(event) => setReply(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !event.metaKey || isImeComposing(event)) return;
          event.preventDefault();
          send();
        }}
        className="max-h-32 min-h-8"
      />
      <IconButton type="submit" size="icon-sm" label={t(($) => $.tickets.send_comment)} disabled={!reply.trim() || comment.isPending}>
        <Send />
      </IconButton>
    </form>
  );
}

export function TicketCard({
  ticket,
  onUnlink,
  page = false,
  onBack,
  details,
  children,
}: {
  ticket: ForkTicket;
  onUnlink?: () => void;
  /** Fills a pane, and scrolls as one. */
  page?: boolean;
  /** Back to the list, where there is no room for both. */
  onBack?: () => void;
  /** Under its state. */
  details?: ReactNode;
  /** Stays in view at the end. */
  children?: ReactNode;
}) {
  const { t } = useT("workbench");
  return (
    <div className={cn("flex flex-col", page ? "min-h-full" : "max-h-[70vh]")}>
      <div className="flex items-center gap-2 px-3 pt-2">
        {onBack ? (
          <IconButton size="icon-xs" label={t(($) => $.tracker.back)} className="@[44rem]/tracker:hidden" onClick={onBack}>
            <ChevronLeft />
          </IconButton>
        ) : null}
        <TicketLogo provider={ticket.provider} />
        <span className="truncate text-caption text-muted-foreground">{ticket.id}</span>
        {onUnlink ? (
          <IconButton size="icon-xs" label={t(($) => $.tickets.unlink)} className="ml-auto" onClick={onUnlink}>
            <Unlink />
          </IconButton>
        ) : null}
        <Button variant="ghost" size="xs" className={onUnlink ? undefined : "ml-auto"} onClick={() => followLink(ticket.url)}>
          {t(($) => $.editor.open_in, { app: trackerName(ticket.provider) })}
          <ArrowUpRight />
        </Button>
      </div>
      <TicketTitle ticket={ticket} />
      <TicketFields ticket={ticket} />
      {details}
      <div className={cn("flex-1 border-t px-3 py-2 text-label", !page && "min-h-0 overflow-y-auto")}>
        {ticket.description.trim() ? (
          <ReadonlyContent content={ticket.description} />
        ) : (
          <p className="text-muted-foreground">{t(($) => $.tickets.no_description)}</p>
        )}
      </div>
      <TicketReply ticket={ticket} />
      {children}
    </div>
  );
}

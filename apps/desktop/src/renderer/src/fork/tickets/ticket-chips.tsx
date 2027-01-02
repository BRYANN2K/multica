// The tickets of an issue as chips under its title: each one opens its card,
// where it is read, changed and unlinked; the last one links another.

import { useState } from "react";
import { Link2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { useT } from "@multica/views/i18n";
import { explain } from "../shared/known-errors";
import { followLink } from "../shared/open-tab";
import { TicketCard, TicketStateIcon } from "./ticket-card";
import { TicketLogo } from "./ticket-logo";
import { ticketKey } from "./ticket-model";
import { AddTicket, ConnectLinear, Suggested } from "./tickets-section";
import { useIssueTickets, type IssueTicket } from "./use-issue-tickets";

const CHIP = "h-7 max-w-full gap-1.5 px-2.5 text-caption";

function TicketChip({ item, onUnlink }: { item: IssueTicket; onUnlink: () => void }) {
  const [open, setOpen] = useState(false);
  const { ticket } = item;
  const label = (
    <>
      <TicketLogo provider={item.provider} />
      <span className="truncate font-medium">{item.provider === "github" ? item.id.replace(/^[^/]+\//, "") : item.id}</span>
      {ticket ? (
        <span className="flex shrink-0 items-center gap-1 font-normal text-muted-foreground">
          <TicketStateIcon state={ticket.state} />
          {ticket.state.name}
        </span>
      ) : null}
    </>
  );
  // A ticket that cannot be read still leads to its tracker.
  if (!ticket) {
    return (
      <Button variant="outline" size="xs" className={CHIP} title={item.url} onClick={() => followLink(item.url)}>
        {label}
      </Button>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="xs" className={CHIP} title={ticket.title} />}>{label}</PopoverTrigger>
      <PopoverContent align="start" className="w-96 gap-0 p-0">
        <TicketCard
          ticket={ticket}
          onUnlink={() => {
            setOpen(false);
            onUnlink();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export function TicketChips({ issueId }: { issueId: string }) {
  const { t } = useT("workbench");
  const { tickets, suggested, accounts, errors, needsLinear, link, unlink } = useIssueTickets(issueId);
  const [adding, setAdding] = useState(false);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {tickets.map((item) => (
          <TicketChip key={item.key} item={item} onUnlink={() => unlink(item)} />
        ))}
        <Popover open={adding} onOpenChange={setAdding}>
          <PopoverTrigger render={<Button variant="outline" size="xs" className={`${CHIP} border-dashed`} />}>
            <Link2 className="size-3.5" />
            {t(($) => $.tickets.link_new)}
          </PopoverTrigger>
          <PopoverContent align="start" className="w-80 p-1 pb-2">
            <AddTicket
              linear={Boolean(accounts?.linear)}
              focus
              onClose={() => setAdding(false)}
              onLink={(ticket) => link({ key: ticketKey(ticket), url: ticket.url })}
            />
          </PopoverContent>
        </Popover>
      </div>
      {errors.map((error) => (
        <p key={error} role="alert" className="text-caption text-muted-foreground">
          {explain(t, error)}
        </p>
      ))}
      {suggested.length > 0 ? <Suggested tickets={suggested} onLink={(chosen) => chosen.forEach(link)} /> : null}
      {needsLinear ? <ConnectLinear /> : null}
    </div>
  );
}

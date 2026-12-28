import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { cn } from "@multica/ui/lib/utils";
import { HostMark, HostStatus, SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "@multica/views/settings";
import type { ForkTicketProvider } from "@shared/fork-tickets";
import { followLink } from "../shared/open-tab";
import { TicketLogo, trackerName } from "../tickets/ticket-logo";
import { reasonOf, ticketAccountsOptions, useConnectLinear } from "../tickets/ticket-queries";
import { ConfirmButton } from "./confirm-button";
import { SwitchRow } from "./rows";

const LINEAR_KEYS = "https://linear.app/settings/account/security";

function TrackerLabel({ provider, connected, status }: { provider: ForkTicketProvider; connected: boolean; status: string }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <HostMark>
        <TicketLogo provider={provider} className="size-4" />
      </HostMark>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2">
        {trackerName(provider)}
        <HostStatus tone={connected ? "success" : "muted"} label={status} />
      </span>
    </span>
  );
}

/** Lines up with the name, past the logo. */
const Detail = ({ children }: { children: string }) => <span className="block pl-12">{children}</span>;

function LinearRow() {
  const { data: accounts, isPending } = useQuery(ticketAccountsOptions());
  const connect = useConnectLinear();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const account = accounts?.linear;
  const problem = accounts?.linearError;
  const close = () => {
    setOpen(false);
    setKey("");
    connect.reset();
  };

  return (
    <div>
      <SettingsRow
        anchor="linear"
        size="none"
        label={
          <TrackerLabel
            provider="linear"
            connected={Boolean(account)}
            status={
              isPending ? "Checking" : account ? `Connected as ${account.name}` : problem ? "Not answering" : "Not connected"
            }
          />
        }
        description={
          <Detail>
            {problem
              ? problem
              : account
              ? `Teams: ${account.teams.join(", ")}`
              : "See and change its tickets from an issue: status, title, priority, assignee and comments."}
          </Detail>
        }
      >
        {account || problem ? (
          <ConfirmButton
            label="Disconnect"
            title="Disconnect Linear?"
            description="The key is deleted from this Mac. Tickets stay linked to their issues, without their status."
            onConfirm={() => connect.mutateAsync("")}
          />
        ) : open || isPending ? null : (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            Connect
          </Button>
        )}
      </SettingsRow>
      {open && !account && !problem ? (
        <form
          className="mx-2 mb-2 flex flex-col gap-2 rounded-lg bg-muted/55 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (key.trim() && !connect.isPending) connect.mutate(key, { onSuccess: close });
          }}
        >
          <div className="flex items-center justify-between gap-4">
            <label htmlFor="linear-key" className="text-label font-medium">
              Personal API key
            </label>
            <Button type="button" variant="link" size="xs" className="px-0" onClick={() => followLink(LINEAR_KEYS)}>
              Create one in Linear
            </Button>
          </div>
          <Input
            id="linear-key"
            type="password"
            autoComplete="off"
            autoFocus
            placeholder="lin_api_"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            aria-invalid={connect.isError || undefined}
            aria-describedby="linear-key-note"
          />
          <p
            id="linear-key-note"
            role={connect.isError ? "alert" : undefined}
            className={cn("text-caption", connect.isError ? "text-destructive" : "text-muted-foreground")}
          >
            {connect.isError ? reasonOf(connect.error) : "Kept encrypted on this Mac. Agents do not get it."}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!key.trim() || connect.isPending}>
              {connect.isPending ? "Connecting" : "Connect"}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

function GitHubRow() {
  const qc = useQueryClient();
  const { data: accounts, isPending, isFetching } = useQuery(ticketAccountsOptions());
  const account = accounts?.github;
  const check = async () => {
    qc.setQueryData(ticketAccountsOptions().queryKey, await window.desktopAPI.forkWorkbench.tickets.accounts(true));
  };
  return (
    <SettingsRow
      anchor="github"
      size="none"
      label={
        <TrackerLabel
          provider="github"
          connected={Boolean(account)}
          status={isPending ? "Checking" : account ? `Connected as ${account.name}` : "Not connected"}
        />
      }
      description={
        <Detail>
          {account ? "Uses the GitHub command line signed in on this Mac." : "Run gh auth login in a terminal, then check again."}
        </Detail>
      }
    >
      {account || isPending ? null : (
        <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void check()}>
          Check again
        </Button>
      )}
    </SettingsRow>
  );
}

export default function TicketsPage() {
  return (
    <SettingsTab title="Tickets" scope="device" showScopeBadge>
      <SettingsSection title="Accounts" description="Tickets are read and changed as you. Each member connects their own.">
        <SettingsCard>
          <LinearRow />
          <GitHubRow />
          <SettingsRow
            anchor="jira"
            size="none"
            label={<TrackerLabel provider="jira" connected={false} status="Links only" />}
            description={<Detail>A Jira ticket can be linked to an issue. Its status is not shown.</Detail>}
          >
            {null}
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="On an issue">
        <SettingsCard>
          <SwitchRow
            setting="linkBranchTickets"
            anchor="link-branch"
            label="Link the ticket of a pull request"
            description="When the name of its branch contains one, such as feat/abc-12-zoom."
          />
          <SwitchRow
            setting="suggestTickets"
            anchor="suggest"
            label="Suggest tickets named in the text"
            description="You choose which ones the issue covers."
          />
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}

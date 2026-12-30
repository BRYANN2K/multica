import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { cn } from "@multica/ui/lib/utils";
import { HostMark, HostStatus, SettingsCard, SettingsRow, SettingsSection, SettingsTab } from "@multica/views/settings";
import { useT } from "@multica/views/i18n";
import { useWorkspaceId } from "@multica/core/hooks";
import type { Project } from "@multica/core/types";
import { HIDDEN_SOURCE, TICKET_REFRESH_MINUTES } from "@shared/fork-settings";
import type { ForkTicketProvider } from "@shared/fork-tickets";
import { useDelayName } from "../shared/delay-name";
import { explain } from "../shared/known-errors";
import { followLink } from "../shared/open-tab";
import { useForkSettings } from "../shared/settings-store";
import { sourceKey } from "../tracker/tracker-model";
import { useSources } from "../tracker/use-tracker";
import { TicketLogo, trackerName } from "../tickets/ticket-logo";
import { ticketAccountsOptions, useConnectLinear } from "../tickets/ticket-queries";
import { ConfirmButton } from "./confirm-button";
import { ChoiceRow, SelectRow, SwitchRow } from "./rows";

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
  const { t } = useT("workbench");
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
              isPending
                ? t(($) => $.common.checking)
                : account
                  ? t(($) => $.settings.connected_as, { name: account.name })
                  : problem
                    ? t(($) => $.settings.not_answering)
                    : t(($) => $.settings.not_connected)
            }
          />
        }
        description={
          <Detail>
            {problem
              ? explain(t, problem)
              : account
                ? t(($) => $.settings.teams, { teams: account.teams.join(", ") })
                : t(($) => $.settings.linear_hint)}
          </Detail>
        }
      >
        {account || problem ? (
          <ConfirmButton
            label={t(($) => $.settings.disconnect)}
            title={t(($) => $.settings.disconnect_ask, { name: trackerName("linear") })}
            description={t(($) => $.settings.disconnect_hint)}
            onConfirm={() => connect.mutateAsync("")}
          />
        ) : open || isPending ? null : (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            {t(($) => $.tickets.connect)}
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
              {t(($) => $.settings.api_key)}
            </label>
            <Button type="button" variant="link" size="xs" className="px-0" onClick={() => followLink(LINEAR_KEYS)}>
              {t(($) => $.settings.create_key)}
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
            {connect.isError ? explain(t, connect.error) : t(($) => $.settings.key_kept)}
          </p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              {t(($) => $.common.cancel)}
            </Button>
            <Button type="submit" size="sm" disabled={!key.trim() || connect.isPending}>
              {connect.isPending ? t(($) => $.tickets.connecting) : t(($) => $.tickets.connect)}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

function GitHubRow() {
  const { t } = useT("workbench");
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
          status={isPending ? t(($) => $.common.checking) : account ? t(($) => $.settings.connected_as, { name: account.name }) : t(($) => $.settings.not_connected)}
        />
      }
      description={
        <Detail>
          {account ? t(($) => $.settings.github_on) : t(($) => $.settings.github_off)}
        </Detail>
      }
    >
      {account || isPending ? null : (
        <Button variant="outline" size="sm" disabled={isFetching} onClick={() => void check()}>
          {t(($) => $.settings.check_again)}
        </Button>
      )}
    </SettingsRow>
  );
}

const FOUND = "found";
const NO_PROJECT = "none";

function SourceRow({ source, found, projects }: { source: string; found: string | undefined; projects: readonly Project[] }) {
  const { t } = useT("workbench");
  const wsId = useWorkspaceId();
  const chosen = useForkSettings((state) => state.ticketProjects);
  const key = sourceKey(wsId, source);
  const provider = source.slice(0, source.indexOf(":")) as ForkTicketProvider;
  const name = source.slice(provider.length + 1);
  const titleOf = (id: string | undefined) => projects.find((project) => project.id === id)?.title ?? t(($) => $.tracker.no_project);
  const options = [
    { value: FOUND, label: t(($) => $.settings.source_found) },
    ...projects.map(({ id, title }) => ({ value: id, label: title })),
    { value: NO_PROJECT, label: t(($) => $.tracker.no_project) },
    { value: HIDDEN_SOURCE, label: t(($) => $.settings.source_hidden) },
  ];
  const choice = chosen[key];
  const kind = t(($) => (provider === "linear" ? $.settings.source_team : $.settings.source_repo));
  return (
    <SelectRow
      anchor={`source-${name}`}
      label={name}
      description={`${kind} · ${choice === HIDDEN_SOURCE ? t(($) => $.settings.source_hidden) : titleOf(choice ?? found)}`}
      value={choice === undefined ? FOUND : choice || NO_PROJECT}
      options={options}
      toPatch={(next) => {
        const { [key]: _before, ...others } = chosen;
        return { ticketProjects: next === FOUND ? others : { ...others, [key]: next === NO_PROJECT ? "" : next } };
      }}
    />
  );
}

/** What the Issues page reads, and where it puts it. */
function SourcesSection() {
  const { t } = useT("workbench");
  const delayName = useDelayName();
  const { projects, repos, accounts, sourceProjects } = useSources();
  const sources = [
    ...(accounts.data?.linear?.teams ?? []).map((team) => `linear:${team}`),
    ...(accounts.data?.github ? [...repos.keys()].map((repo) => `github:${repo}`) : []),
  ];
  return (
    <SettingsSection title={t(($) => $.settings.sources)} description={t(($) => $.settings.sources_hint)}>
      <SettingsCard>
        {sources.map((source) => (
          <SourceRow key={source} source={source} found={sourceProjects.found.get(source)} projects={projects} />
        ))}
        <ChoiceRow
          setting="ticketRefreshMinutes"
          anchor="refresh-tickets"
          label={t(($) => $.settings.refresh_tickets)}
          description={t(($) => $.settings.refresh_tickets_hint)}
          options={TICKET_REFRESH_MINUTES.map((minutes) => ({ value: minutes, label: minutes ? delayName(minutes * 60) : t(($) => $.settings.never) }))}
        />
      </SettingsCard>
    </SettingsSection>
  );
}

export default function TicketsPage() {
  const { t } = useT("workbench");
  return (
    <SettingsTab title={t(($) => $.tickets.title)} scope="device" showScopeBadge>
      <SettingsSection title={t(($) => $.settings.accounts)} description={t(($) => $.settings.accounts_hint)}>
        <SettingsCard>
          <LinearRow />
          <GitHubRow />
          <SettingsRow
            anchor="jira"
            size="none"
            label={<TrackerLabel provider="jira" connected={false} status={t(($) => $.settings.links_only)} />}
            description={<Detail>{t(($) => $.settings.jira_hint)}</Detail>}
          >
            {null}
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <SourcesSection />
      <SettingsSection title={t(($) => $.settings.on_issue)}>
        <SettingsCard>
          <SwitchRow
            setting="linkBranchTickets"
            anchor="link-branch"
            label={t(($) => $.settings.link_branch)}
            description={t(($) => $.settings.link_branch_hint)}
          />
          <SwitchRow
            setting="suggestTickets"
            anchor="suggest"
            label={t(($) => $.settings.suggest)}
            description={t(($) => $.settings.suggest_hint)}
          />
        </SettingsCard>
      </SettingsSection>
    </SettingsTab>
  );
}

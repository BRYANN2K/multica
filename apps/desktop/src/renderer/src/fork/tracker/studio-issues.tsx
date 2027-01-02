// The Issues page of the Studio frame: what is open in Linear and GitHub, the
// one being read beside it, and what makes a task of one or several. The rules
// are those of the page of the other frame; only the layout is its own.

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useIsGuest } from "@multica/core/permissions";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { ArrowUpRight, ChevronLeft, CircleAlert, CircleDot, RefreshCw, Settings, User } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { Skeleton } from "@multica/ui/components/ui/skeleton";
import { cn } from "@multica/ui/lib/utils";
import { SegmentedToggle } from "@multica/views/common/segmented-toggle";
import { ReadonlyContent } from "@multica/views/editor";
import { useT } from "@multica/views/i18n";
import { useNavigation } from "@multica/views/navigation";
import { useListKeys } from "@multica/views/window/list-keys";
import { Message } from "../shared/message";
import { followLink, openSettings } from "../shared/open-tab";
import { Picker } from "../shared/picker";
import { TicketFields, TicketReply, TicketTitle } from "../tickets/ticket-card";
import { TicketLogo, trackerName } from "../tickets/ticket-logo";
import { ticketChoicesOptions } from "../tickets/ticket-queries";
import { MakeBox } from "./make-box";
import { StudioIssueList } from "./studio-issue-list";
import { PullChips, TaskChip } from "./tracker-list";
import type { Place, TrackerRow } from "./tracker-model";
import { Problems, useAddableTasks } from "./tracker-page";
import { useAssignTickets } from "./use-make-tasks";
import { ALL, useTrackerPage } from "./use-tracker-page";

/** What can be taken, what was, then the rest. */
const TABS: readonly Place[] = ["take", "tracked", "others", "all"];
const TAKE = "take";
const OPEN_MENU = '[role="dialog"], [role="menu"], [role="listbox"]';

export function StudioIssues() {
  const { t } = useT("workbench");
  const page = useTrackerPage({ sources: true });
  const { wsId, tracker, connected, partial, place, ordered, chosen, checked } = page;
  const { projects, loading, accounts } = tracker;
  const guest = useIsGuest(wsId);
  const paths = useWorkspacePaths();
  const { push } = useNavigation();

  // Without a choice the first one is read, where there is room for both.
  const reading = page.reading ?? (chosen.length === 0 ? (ordered[0] ?? null) : null);
  const at = reading ? ordered.indexOf(reading) : -1;
  const focus = useRef(false);
  const pane = useRef<HTMLElement>(null);
  useListKeys({
    move: (by) => {
      const next = ordered[at < 0 ? 0 : at + by];
      if (!next) return;
      focus.current = true;
      page.read(next.key);
    },
    open: () => {
      const task = chosen.length === 0 ? reading?.tasks[0] : undefined;
      if (task) push(paths.issueDetail(issueRouteRef(task)));
      else pane.current?.querySelector<HTMLElement>("[data-tracker-make]")?.focus();
    },
  });
  const latest = useRef({ reading, checked, onCheck: page.onCheck });
  latest.current = { reading, checked, onCheck: page.onCheck };
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "x" || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest(`input, textarea, [contenteditable="true"], ${OPEN_MENU}`)) return;
      const { reading: row, checked: set, onCheck } = latest.current;
      if (!row) return;
      event.preventDefault();
      onCheck([row.key], !set.has(row.key));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const trackers = (["linear", "github"] as const).filter((provider) => accounts?.[provider]);

  return (
    <div data-slot="studio-issues" className="@container/tracker flex h-full min-h-0 flex-1 flex-col">
      <header className="flex min-h-11.5 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-4 py-1.5">
        <h1 className="shrink-0 text-body font-semibold">{t(($) => $.tracker.title)}</h1>
        <div className="no-scrollbar min-w-0 overflow-x-auto">
          <SegmentedToggle<Place>
            value={place}
            onChange={page.setPlace}
            equalWidth={false}
            options={TABS.map((of) => [
              of,
              <span key={of}>
                {t(($) => $.tracker.place[of])}{" "}
                {loading || partial || of === "all" ? null : <span className="tabular-nums">{page.count(of)}</span>}
              </span>,
            ])}
          />
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-1.5">
          <Picker
            label={t(($) => $.tracker.project)}
            text={page.projectItems.find(({ value }) => value === page.projectId)?.label ?? t(($) => $.tracker.all_projects)}
            placeholder={t(($) => $.tracker.find_project)}
            align="end"
            className="max-w-36"
            value={page.projectId}
            groups={[{ items: page.projectItems }]}
            onPick={page.setProject}
          />
          {trackers.length > 1 || page.source !== ALL ? (
            <SegmentedToggle
              value={page.source}
              onChange={page.setSource}
              equalWidth={false}
              options={[[ALL, t(($) => $.tracker.all_sources)], ...trackers.map((provider) => [provider, trackerName(provider)] as const)]}
            />
          ) : null}
          <IconButton size="icon-xs" label={t(($) => $.common.refresh)} onClick={tracker.refresh}>
            <RefreshCw className={tracker.fetching ? "animate-spin motion-reduce:animate-none" : undefined} />
          </IconButton>
          <IconButton size="icon-xs" label={t(($) => $.tickets.settings)} onClick={() => openSettings("tickets")}>
            <Settings />
          </IconButton>
        </div>
      </header>
      <Problems tracker={tracker} />
      {loading ? (
        <IssuesSkeleton />
      ) : !connected ? (
        <Message
          icon={CircleDot}
          title={t(($) => $.tracker.not_connected)}
          action={
            <Button size="sm" variant="outline" onClick={() => openSettings("tickets")}>
              {t(($) => $.tickets.connect)}
            </Button>
          }
        >
          {t(($) => $.tracker.not_connected_hint)}
        </Message>
      ) : ordered.length === 0 && partial ? (
        // What failed is said above, in the tracker's own words.
        <div role="alert" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
          <CircleAlert aria-hidden className="size-6 text-destructive" />
          <Button size="sm" variant="outline" onClick={tracker.refresh}>
            {t(($) => $.common.refresh)}
          </Button>
        </div>
      ) : ordered.length === 0 ? (
        <Message icon={CircleDot} title={t(($) => $.tracker.empty[place])}>
          {page.madeNote}
        </Message>
      ) : (
        <div className="flex min-h-0 flex-1">
          <StudioIssueList
            wsId={wsId}
            groups={page.groups}
            by={page.by}
            projects={projects}
            current={reading?.key ?? null}
            checked={checked}
            focus={focus}
            onRead={page.read}
            onCheck={page.onCheck}
            className={cn("w-full shrink-0 border-border @3xl/tracker:w-[39%] @3xl/tracker:min-w-80 @3xl/tracker:border-r", (page.reading || chosen.length > 0) && "@max-3xl/tracker:hidden")}
          />
          <aside
            ref={pane}
            aria-label={reading ? reading.ticket.id : t(($) => $.tracker.make)}
            className={cn("@container/reading min-h-0 min-w-0 flex-1 overflow-y-auto", !page.reading && chosen.length === 0 && "@max-3xl/tracker:hidden")}
          >
            <Reading key={reading?.key ?? ""} page={page} reading={reading} guest={guest} />
          </aside>
        </div>
      )}
    </div>
  );
}

function Reading({ page, reading, guest }: { page: ReturnType<typeof useTrackerPage>; reading: TrackerRow | null; guest: boolean }) {
  const { t } = useT("workbench");
  const { wsId, chosen, madeNote } = page;
  const paths = useWorkspacePaths();
  const { push } = useNavigation();
  const addable = useAddableTasks(wsId);
  const [wanted, setWanted] = useState(false);
  const targets = chosen.length > 0 ? chosen : reading ? [reading] : [];
  // Reading what others do is not the start of a task.
  const open = !guest && targets.length > 0 && (chosen.length > 0 || wanted || reading?.place === "take");
  const ticket = reading?.ticket;
  const openIn = ticket ? (
    <Button type="button" size="sm" variant="ghost" onClick={() => followLink(ticket.url)}>
      <ArrowUpRight />
      {t(($) => $.editor.open_in, { app: trackerName(ticket.provider) })}
    </Button>
  ) : null;

  return (
    <div className="flex flex-col gap-4 px-7 py-6">
      <IconButton size="icon-xs" label={t(($) => $.tracker.back)} className="@3xl/tracker:hidden" onClick={page.onBack}>
        <ChevronLeft />
      </IconButton>
      {ticket && chosen.length === 0 ? (
        <>
          <div className="flex flex-col gap-1">
            <p className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
              <TicketLogo provider={ticket.provider} />
              <span className="truncate font-mono">{ticket.id}</span>
              {ticket.author ? <span className="truncate">{ticket.author}</span> : null}
            </p>
            <TicketTitle key={ticket.id} ticket={ticket} className="-mx-2 text-title font-semibold" />
            <TicketFields ticket={ticket} className="-mx-2 px-0 py-0" />
            {reading.tasks.length + ticket.pulls.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1 pt-1">
                {reading.tasks.map((task) => (
                  <TaskChip key={task.id} task={task} wsId={wsId} />
                ))}
                <PullChips row={reading} />
              </div>
            ) : null}
          </div>
          {ticket.description.trim() ? (
            <>
              <blockquote className="border-l-2 border-border pl-4 text-body break-words">
                <ReadonlyContent content={ticket.description} />
              </blockquote>
              <p className="text-caption text-muted-foreground">{t(($) => $.tracker.written_outside)}</p>
            </>
          ) : (
            <p className="text-body text-muted-foreground">{t(($) => $.tickets.no_description)}</p>
          )}
        </>
      ) : null}
      {madeNote}
      {open ? (
        <MakeBox
          key={targets.map(({ key }) => key).join(" ")}
          studio
          wsId={wsId}
          rows={targets}
          projects={page.tracker.projects}
          tasks={addable}
          onDone={page.onDone}
          onOpen={(task) => push(paths.issueDetail(issueRouteRef(task)))}
          onClear={chosen.length > 0 ? page.onClear : undefined}
          hint={<Kinds rows={targets} />}
        >
          {chosen.length > 0 ? <AssignAll rows={chosen} onDone={page.onClear} /> : openIn}
        </MakeBox>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {guest || !reading ? null : (
            <Button size="sm" variant="outline" data-tracker-make onClick={() => setWanted(true)}>
              {reading.tasks.length > 0 ? t(($) => $.tracker.make_another) : t(($) => $.tracker.make)}
            </Button>
          )}
          {openIn}
        </div>
      )}
      {ticket && chosen.length === 0 ? <TicketReply ticket={ticket} className="border-t-0 p-0" /> : null}
    </div>
  );
}

/** What their tracker says they are. Nothing is worked out from their words. */
function Kinds({ rows }: { rows: readonly TrackerRow[] }) {
  const { t } = useT("workbench");
  const byTracker = Map.groupBy(rows, ({ ticket }) => ticket.provider);
  return [...byTracker].map(([provider, of]) => {
    const labels = [...new Set(of.flatMap(({ ticket }) => ticket.labels))];
    return labels.length > 0 ? (
      <p key={provider} className="min-w-0 break-words">
        <span className="text-muted-foreground">{t(($) => $.tracker.kind_in, { app: trackerName(provider) })}</span>{" "}
        <span className="font-medium">{labels.join(", ")}</span>
      </p>
    ) : null;
  });
}

/** Gives the chosen issues to someone without making a task of them. */
function AssignAll({ rows, onDone }: { rows: readonly TrackerRow[]; onDone: () => void }) {
  const { t } = useT("workbench");
  const assign = useAssignTickets();
  const tickets = rows.map(({ ticket }) => ticket);
  // The people of a tracker are known for one source at a time.
  const one = tickets.every(({ source }) => source === tickets[0]!.source);
  const choices = useQuery({ ...ticketChoicesOptions(tickets[0]!), enabled: one });
  const providers = [...new Set(tickets.map(({ provider }) => provider))];
  return (
    <Picker
      label={t(($) => $.tickets.assign_to)}
      placeholder={t(($) => $.tickets.assign_to)}
      empty={t(($) => $.tickets.nobody_found)}
      align="end"
      trigger={
        <Button type="button" size="sm" variant="ghost" disabled={assign.isPending}>
          <User />
          {t(($) => $.tickets.assign_to)}
        </Button>
      }
      groups={[
        {
          items: [
            { value: TAKE, label: t(($) => $.tracker.take_in[providers.length > 1 ? "both" : providers[0]!]) },
            ...(one ? (choices.data?.people ?? []) : []).map(({ id, name }) => ({ value: `person:${id}`, label: name })),
          ],
        },
      ]}
      onPick={(value) =>
        assign.mutate({ tickets, to: value === TAKE ? null : value.slice("person:".length) }, { onSuccess: (failed) => failed.length === 0 && onDone() })
      }
    />
  );
}

function IssuesSkeleton() {
  return (
    <div aria-busy="true" data-testid="issues-loading" className="flex min-h-0 flex-1">
      <div className="flex w-[39%] shrink-0 flex-col gap-2 border-r border-border p-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-7 w-full rounded-lg" />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-7">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-28 w-full rounded-card" />
      </div>
    </div>
  );
}

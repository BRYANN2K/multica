// The workbench's pages in the settings: what it connects to, and how it
// behaves on this computer. Listed with the app's own, so the navigation, its
// search and the command menu all find them.

import { lazy, Suspense, useMemo, type ComponentType } from "react";
import { AppWindow, GitPullRequest, Globe, ListChecks, ListTree, MessagesSquare, SquareTerminal } from "@multica/ui/icons";
import { registerHostSettings, type HostSettingsPage } from "@multica/views/extensions";
import { useT } from "@multica/views/i18n";
import { followForkSettings } from "../shared/settings-store";

function page(load: () => Promise<{ default: ComponentType }>): ComponentType {
  const Page = lazy(load);
  return function HostSettingsPage() {
    return (
      <Suspense fallback={null}>
        <Page />
      </Suspense>
    );
  };
}

// Made once: a page made again at each draw would lose what is typed in it.
const TicketsPage = page(() => import("./tickets-page"));
const PlanPage = page(() => import("@multica/views/projects/plan").then((m) => ({ default: m.PlanSettingsPage })));
const RunsPage = page(() => import("@multica/views/chat/run").then((m) => ({ default: m.RunSettingsPage })));
const PullsPage = page(() => import("@multica/views/chat/discussion").then((m) => ({ default: m.DiscussionSettingsPage })));
const BrowserPage = page(() => import("./browser-page"));
const TerminalsPage = page(() => import("./terminals-page"));
const RunningAppsPage = page(() => import("./running-apps-page"));

/** Words that find a page: those of the language, then names that are the same in all. */
const words = (translated: string, ...names: string[]) => [...translated.split(",").map((word) => word.trim()), ...names];

function useWorkbenchPages(): readonly HostSettingsPage[] {
  const { t } = useT("workbench");
  const { t: tp } = useT("plan");
  const { t: tc } = useT("chat");
  return useMemo(
    () => [
      {
        value: "tickets",
        label: t(($) => $.tickets.title),
        icon: ListChecks,
        group: "connections",
        description: t(($) => $.settings.about.tickets),
        keywords: words(t(($) => $.settings.words.tickets), "Linear", "Jira", "GitHub issues", "tickets"),
        rows: [
          { anchor: "linear", title: "Linear", description: t(($) => $.settings.about.connect), keywords: ["API key"] },
          { anchor: "refresh-tickets", title: t(($) => $.settings.refresh_tickets) },
          { anchor: "link-branch", title: t(($) => $.settings.link_branch) },
          { anchor: "suggest", title: t(($) => $.settings.suggest) },
        ],
        Content: TicketsPage,
      },
      {
        value: "plan",
        label: tp(($) => $.settings.name),
        icon: ListTree,
        group: "device",
        description: tp(($) => $.settings.description),
        keywords: words(t(($) => $.settings.words.plan), tp(($) => $.title), "Inbox"),
        rows: [
          { anchor: "nobody", title: tp(($) => $.settings.nobody) },
          { anchor: "auto-restart", title: tp(($) => $.settings.auto_restart) },
          { anchor: "disk", title: tp(($) => $.settings.disk) },
          { anchor: "rows", title: tp(($) => $.settings.rows) },
          { anchor: "night", title: tp(($) => $.settings.night_from) },
          { anchor: "model-checks", title: tp(($) => $.settings.model_checks) },
          { anchor: "words", title: tp(($) => $.settings.words) },
        ],
        Content: PlanPage,
      },
      {
        value: "chat-runs",
        label: tc(($) => $.run.settings.title),
        icon: MessagesSquare,
        group: "device",
        description: tc(($) => $.run.settings.description),
        keywords: words(t(($) => $.settings.words.runs)),
        rows: [
          { anchor: "open-messages", title: tc(($) => $.run.settings.open_messages) },
          { anchor: "wait-seconds", title: tc(($) => $.run.settings.wait_seconds), keywords: ["sleep"] },
          { anchor: "wait-commands", title: tc(($) => $.run.settings.wait_commands), keywords: ["GitHub Actions", "CI"] },
        ],
        Content: RunsPage,
      },
      {
        value: "chat-pulls",
        label: tc(($) => $.pull.settings.title),
        icon: GitPullRequest,
        group: "device",
        description: tc(($) => $.pull.settings.description),
        keywords: ["pull request", "PR", "CI", "GitHub"],
        rows: [
          { anchor: "hold-to-merge", title: tc(($) => $.pull.settings.hold) },
          { anchor: "log-lines", title: tc(($) => $.pull.settings.log_lines) },
          { anchor: "watch-on_open", title: tc(($) => $.pull.settings.on_open) },
          { anchor: "watch-rerun", title: tc(($) => $.pull.settings.rerun) },
          { anchor: "watch-repair", title: tc(($) => $.pull.settings.repair) },
          { anchor: "watch-days", title: tc(($) => $.pull.settings.days) },
          { anchor: "watch-max_turns", title: tc(($) => $.pull.settings.max_turns) },
        ],
        Content: PullsPage,
      },
      {
        value: "browser",
        label: t(($) => $.tab.browser),
        icon: Globe,
        group: "device",
        description: t(($) => $.settings.about.browser),
        keywords: words(t(($) => $.settings.words.browser)),
        rows: [
          { anchor: "links", title: t(($) => $.settings.links), keywords: [t(($) => $.settings.default_browser)] },
          { anchor: "browser-agents", title: t(($) => $.settings.agent_browser) },
          { anchor: "sites", title: t(($) => $.settings.sign_ins), keywords: ["cookies", t(($) => $.settings.clear_browser)] },
        ],
        Content: BrowserPage,
      },
      {
        value: "terminals",
        label: t(($) => $.settings.terminals),
        icon: SquareTerminal,
        group: "device",
        description: t(($) => $.settings.about.terminals),
        keywords: words(t(($) => $.settings.words.terminals), "Ghostty", "SSH"),
        rows: [
          { anchor: "text-size", title: t(($) => $.settings.text_size) },
          { anchor: "terminal-grace", title: t(($) => $.settings.terminal_grace) },
          { anchor: "terminal-agents", title: t(($) => $.settings.agent_terminals) },
          { anchor: "commands", title: t(($) => $.terminal.saved_commands), keywords: ["SSH"] },
        ],
        Content: TerminalsPage,
      },
      {
        value: "running-apps",
        label: t(($) => $.settings.apps),
        icon: AppWindow,
        group: "device",
        description: t(($) => $.settings.about.apps),
        keywords: words(t(($) => $.settings.words.apps), "Run", "dev server"),
        rows: [
          { anchor: "open-ready", title: t(($) => $.settings.open_ready) },
          { anchor: "idle", title: t(($) => $.settings.idle) },
          { anchor: "test-servers", title: t(($) => $.settings.test_servers) },
          { anchor: "kept", title: t(($) => $.settings.kept) },
        ],
        Content: RunningAppsPage,
      },
    ],
    [t, tp, tc],
  );
}

export function registerWorkbenchSettings(): void {
  followForkSettings();
  registerHostSettings(useWorkbenchPages);
}

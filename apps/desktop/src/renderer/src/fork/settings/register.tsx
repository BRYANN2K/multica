// The workbench's pages in the settings: what it connects to, and how it
// behaves on this computer. Listed with the app's own, so the navigation, its
// search and the command menu all find them.

import { lazy, Suspense, type ComponentType } from "react";
import { AppWindow, Globe, ListChecks, ListTree, MessagesSquare, SquareTerminal } from "@multica/ui/icons";
import { registerHostSettings } from "@multica/views/extensions";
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

export function registerWorkbenchSettings(): void {
  followForkSettings();
  registerHostSettings([
    {
      value: "tickets",
      label: "Tickets",
      icon: ListChecks,
      group: "connections",
      description: "Linear, GitHub and Jira tickets on your issues",
      keywords: ["Linear", "Jira", "GitHub issues", "tracker"],
      rows: [
        { anchor: "linear", title: "Linear", description: "Connect your account", keywords: ["API key"] },
        { anchor: "link-branch", title: "Link the ticket of a pull request" },
        { anchor: "suggest", title: "Suggest tickets named in the text" },
      ],
      Content: page(() => import("./tickets-page")),
    },
    {
      value: "plan",
      label: "Plan",
      icon: ListTree,
      group: "device",
      description: "What the plan reports, and when",
      keywords: ["Inbox", "nobody", "notifications"],
      rows: [
        { anchor: "nobody", title: "Report a card with nobody on it" },
        { anchor: "auto-restart", title: "Restart a crashed run" },
        { anchor: "disk", title: "Report a disk almost full", keywords: ["disk space"] },
        { anchor: "rows", title: "Rows shown first", keywords: ["show more"] },
        { anchor: "words", title: "How your agents write a check", keywords: ["criteria", "verdict"] },
      ],
      Content: page(() => import("@multica/views/projects/plan").then((m) => ({ default: m.PlanSettingsPage }))),
    },
    {
      value: "chat-runs",
      label: "Runs in chat",
      icon: MessagesSquare,
      group: "device",
      description: "How a bot's run on a card reads as a conversation",
      keywords: ["conversation", "waiting", "agent log"],
      rows: [
        { anchor: "open-messages", title: "Messages left open" },
        { anchor: "wait-seconds", title: "When a pause counts as waiting", keywords: ["sleep"] },
        { anchor: "wait-commands", title: "Commands that only wait", keywords: ["GitHub Actions", "CI"] },
      ],
      Content: page(() => import("@multica/views/chat/run").then((m) => ({ default: m.RunSettingsPage }))),
    },
    {
      value: "browser",
      label: "Browser",
      icon: Globe,
      group: "device",
      description: "Where links open, and what agents may do",
      keywords: ["links", "cookies", "sign-in"],
      rows: [
        { anchor: "links", title: "Open links in", keywords: ["default browser"] },
        { anchor: "browser-agents", title: "Let agents use the browser" },
        { anchor: "sites", title: "Saved sign-ins", keywords: ["cookies", "clear browsing data"] },
      ],
      Content: page(() => import("./browser-page")),
    },
    {
      value: "terminals",
      label: "Terminals",
      icon: SquareTerminal,
      group: "device",
      description: "Text size, agents and saved commands",
      keywords: ["Ghostty", "SSH", "shell"],
      rows: [
        { anchor: "text-size", title: "Text size", keywords: ["font"] },
        { anchor: "terminal-grace", title: "Closing a tab where a command runs", keywords: ["stop", "undo"] },
        { anchor: "terminal-agents", title: "Let agents use terminals" },
        { anchor: "commands", title: "Saved commands", keywords: ["SSH"] },
      ],
      Content: page(() => import("./terminals-page")),
    },
    {
      value: "running-apps",
      label: "Running apps",
      icon: AppWindow,
      group: "device",
      description: "Apps started from a pull request",
      keywords: ["Run", "environments", "preview", "dev server"],
      rows: [
        { anchor: "open-ready", title: "Open an app when it is ready" },
        { anchor: "idle", title: "Stop an app nobody looks at" },
        { anchor: "test-servers", title: "Hide test servers", keywords: ["environments"] },
        { anchor: "kept", title: "Kept on this Mac", keywords: ["disk space", "storage"] },
      ],
      Content: page(() => import("./running-apps-page")),
    },
  ]);
}

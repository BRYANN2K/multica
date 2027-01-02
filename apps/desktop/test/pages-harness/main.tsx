// The Pipeline, the Inbox and the Issues on synthetic data. Not part of the app.
// pnpm --filter @multica/desktop exec vite --config test/pages-harness/vite.config.mts
// then ?scene=pipeline|columns|one|two|seven|plain|many|empty|inbox|issues|chosen
// &theme=dark|light&locale=en|fr|…&width=1440&height=848
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import type { SupportedLocale } from "@multica/core/i18n";
import { PagesHarness } from "@multica/views/window/pages-harness";
import { StudioIssues } from "../../src/renderer/src/fork/tracker/studio-issues";
import { useTrackerStore } from "../../src/renderer/src/fork/tracker/tracker-store";
import { useForkSettings } from "../../src/renderer/src/fork/shared/settings-store";
import type { ForkOpenTicket } from "../../src/shared/fork-tickets";
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/geist-mono";
import "../../src/renderer/src/globals.css";

const params = new URLSearchParams(window.location.search);
const locale = (params.get("locale") ?? "en") as SupportedLocale;
const scene = params.get("scene") ?? "pipeline";
document.documentElement.classList.toggle("dark", params.get("theme") !== "light");
document.documentElement.lang = locale;

const DAY = 24 * 60 * 60_000;
const ticket = (number: number, title: string, days: number, more: Partial<ForkOpenTicket> = {}): ForkOpenTicket => ({
  provider: "linear",
  source: "linear:ABC",
  id: `ABC-${number}`,
  url: `https://linear.app/example/issue/ABC-${number}`,
  title,
  description: "Après signature, le document envoyé n’a plus son en-tête. Reproduit sur deux comptes d’essai.",
  state: { id: "s1", name: "Todo", kind: "todo" },
  assignee: null,
  priority: "medium",
  mine: false,
  author: "sam",
  updatedAt: new Date(Date.now() - days * DAY).toISOString(),
  labels: [],
  pulls: [],
  ...more,
});
const onGitHub = (number: number, title: string, days: number, more: Partial<ForkOpenTicket> = {}) =>
  ticket(number, title, days, { provider: "github", source: "github:example/atelier", priority: null, id: `example/atelier#${number}`, url: `https://github.com/example/atelier/issues/${number}`, ...more });
const TICKETS = [
  ticket(231, "Le document signé perd son en-tête", 1, { priority: "urgent", labels: ["Anomalie"] }),
  onGitHub(341, "Agenda : raccourci pour revenir à aujourd’hui", 2),
  ticket(229, "Choisir le ton des messages par client", 3),
  ticket(226, "Mettre à jour les dépendances", 5),
  onGitHub(338, "Faut-il garder les images dix ans ?", 6),
  ticket(220, "Un sujet que quelqu’un d’autre a pris", 2, { assignee: { id: "u2", name: "Noa" } }),
];
const person = { id: "u2", name: "Noa" };
window.desktopAPI = {
  forkWorkbench: {
    tickets: {
      accounts: async () => ({ linear: { id: "u1", name: "Sam", teams: ["ABC"] }, linearError: null, github: { name: "sam" } }),
      open: async () => ({ tickets: TICKETS, errors: {}, unread: [], cut: [] }),
      choices: async () => ({ states: [], people: [person] }),
    },
  },
} as never;
// Which project a Linear team is for is the person's to say.
useForkSettings.setState({ ticketProjects: { "ws-fixture/linear:ABC": "project-1" } });
if (scene === "chosen") useTrackerStore.getState().check("ws-fixture", TICKETS.slice(0, 2).map(({ provider, id }) => `${provider}:${id}`));

function Page() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const go = (path: string) => void navigate(path, { replace: true });
  return (
    <PagesHarness
      scene={scene}
      locale={locale}
      width={Number(params.get("width")) || undefined}
      height={Number(params.get("height")) || undefined}
      navigation={{ push: go, replace: go, back: () => {}, pathname, searchParams: new URLSearchParams(search), hash: "", getShareableUrl: (path) => `https://app.example.com${path}` }}
      api={{
        listProjectResources: (id: string) => ({
          resources: id === "project-1" ? [{ id: "r1", project_id: id, resource_type: "github_repo", resource_ref: { url: "https://github.com/example/atelier" } }] : [],
          total: 1,
        }),
      }}
    >
      {scene === "issues" || scene === "chosen" ? <StudioIssues /> : undefined}
    </PagesHarness>
  );
}

createRoot(document.getElementById("root")!).render(
  <MemoryRouter initialEntries={["/synthetic/page"]}>
    <Page />
  </MemoryRouter>,
);

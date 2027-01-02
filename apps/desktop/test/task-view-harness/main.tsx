// The centre of a studio on synthetic data. Not part of the app.
// pnpm --filter @multica/desktop exec vite --config test/task-view-harness/vite.config.mts
// then ?scene=changes|criteria|preview|review|release|sheet|document|past|automation|guest|empty
// |map|start|start-fields|start-audit|start-plain|start-many
// |dossier|dossier-empty|dossier-ready|dossier-contested|dossier-long|dossier-diagram|dossier-guest|pass|audit
// &theme=dark|light&locale=en|fr|…&width=992&height=679
import { createRoot } from "react-dom/client";
import type { SupportedLocale } from "@multica/core/i18n";
import { TaskViewHarness } from "@multica/views/window/task-view/harness";
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/geist-mono";
import "../../src/renderer/src/globals.css";

const params = new URLSearchParams(window.location.search);
const locale = (params.get("locale") ?? "en") as SupportedLocale;
document.documentElement.classList.toggle("dark", params.get("theme") !== "light");
document.documentElement.lang = locale;

createRoot(document.getElementById("root")!).render(
  <TaskViewHarness
    scene={params.get("scene") ?? undefined}
    locale={locale}
    width={Number(params.get("width")) || undefined}
    height={Number(params.get("height")) || undefined}
  />,
);

// The step bar, the trail and the strip on synthetic data. Not part of the app.
// pnpm --filter @multica/desktop exec vite --config test/task-frame-harness/vite.config.mts
// then ?scene=assemble|explore|compose|measure|shake|watch|approve|look|deliver|returned|held|blocked|failed
// &theme=dark|light&locale=en|fr|…&count=200
import { createRoot } from "react-dom/client";
import type { SupportedLocale } from "@multica/core/i18n";
import { TaskFrameHarness } from "@multica/views/window/task-frame/harness";
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/geist-mono";
import "../../src/renderer/src/globals.css";

const params = new URLSearchParams(window.location.search);
const locale = (params.get("locale") ?? "en") as SupportedLocale;
document.documentElement.classList.toggle("dark", params.get("theme") !== "light");
document.documentElement.lang = locale;

createRoot(document.getElementById("root")!).render(
  <TaskFrameHarness scene={params.get("scene") ?? undefined} locale={locale} count={Number(params.get("count")) || undefined} />,
);

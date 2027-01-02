// The automations page on synthetic data. Not part of the app.
// pnpm --filter @multica/desktop exec vite --config test/automations-harness/vite.config.mts
// then ?scene=full|draft|refused|empty
// &theme=dark|light&locale=en|fr|…&width=1440&height=848
import { createRoot } from "react-dom/client";
import type { SupportedLocale } from "@multica/core/i18n";
import { AutomationsHarness } from "@multica/views/window/automations/harness";
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/geist-mono";
import "../../src/renderer/src/globals.css";

const params = new URLSearchParams(window.location.search);
const locale = (params.get("locale") ?? "en") as SupportedLocale;
document.documentElement.classList.toggle("dark", params.get("theme") !== "light");
document.documentElement.lang = locale;

createRoot(document.getElementById("root")!).render(
  <AutomationsHarness
    scene={params.get("scene") ?? undefined}
    locale={locale}
    width={Number(params.get("width")) || undefined}
    height={Number(params.get("height")) || undefined}
  />,
);

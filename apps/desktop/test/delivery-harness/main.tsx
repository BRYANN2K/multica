// Versions and passing a task on, on synthetic data. Not part of the app.
// pnpm --filter @multica/desktop exec vite --config test/delivery-harness/vite.config.mts
// then ?scene=version|prepare|nothing|many|roads|road|ahead|pass|ask|sheet|try
// &theme=dark|light&locale=en|fr|…&width=992&height=679
import { createRoot } from "react-dom/client";
import type { SupportedLocale } from "@multica/core/i18n";
import { DeliveryHarness } from "@multica/views/delivery/harness";
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/geist-mono";
import "../../src/renderer/src/globals.css";

const params = new URLSearchParams(window.location.search);
const locale = (params.get("locale") ?? "en") as SupportedLocale;
document.documentElement.classList.toggle("dark", params.get("theme") !== "light");
document.documentElement.lang = locale;

createRoot(document.getElementById("root")!).render(
  <DeliveryHarness
    scene={params.get("scene") ?? undefined}
    locale={locale}
    width={Number(params.get("width")) || undefined}
    height={Number(params.get("height")) || undefined}
  />,
);

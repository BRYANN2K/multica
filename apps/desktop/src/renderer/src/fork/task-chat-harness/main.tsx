/**
 * The task chat alone in a browser, on synthetic data, with the desktop's
 * tokens and fonts:
 *
 *   pnpm --filter @multica/desktop exec vite --config src/renderer/src/fork/task-chat-harness/vite.config.ts
 *
 * `?s=working|review|asking|long&l=fr&t=light&w=412|full&ctx=1`
 */
import ReactDOM from "react-dom/client";
import { SCENARIOS, TaskChatHarness } from "@multica/views/task-chat/harness";
import { RESOURCES } from "@multica/views/locales";
import type { SupportedLocale } from "@multica/core/i18n";
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/geist-mono";
import "../../globals.css";

const params = new URLSearchParams(window.location.search);
const scenario = SCENARIOS[(params.get("s") as keyof typeof SCENARIOS) ?? "working"]?.() ?? SCENARIOS.working();
const locale = (params.get("l") ?? "en") as SupportedLocale;
const light = params.get("t") === "light";
const width = params.get("w") ?? "412";
document.documentElement.classList.toggle("dark", !light);
document.documentElement.style.colorScheme = light ? "light" : "dark";
document.documentElement.lang = locale;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <div className="flex h-full bg-background text-foreground">
    <div className="h-full min-w-0 border-r" style={{ width: width === "full" ? "100%" : Number(width) }}>
      <TaskChatHarness
        scenario={scenario}
        locale={locale}
        resources={RESOURCES}
        onReady={(harness) => Object.assign(window, { taskChat: harness })}
        liveContext={params.has("ctx") ? { key: "sample", label: "Hold card", detail: "Frame", href: "https://design.example.com/c/sample?frame=f1" } : undefined}
      />
    </div>
  </div>,
);

// What is shown in the right pane: its own Orca-style tab strip plus content
// adapters for terminals, files, diffs, and task/PR views. Browser pages stay
// in `BrowserHost`, which overlays `[data-pane-body="right"]` without reloading.

import { useT } from "@multica/views/i18n";
import { splitTabUrl, type Tab } from "@/stores/tab-store";
import { FileScreen } from "../files/file-page";
import { DiffsPage } from "../review/diffs-page";
import { IssueReviewPage } from "../review/issue-review-page";
import { ResizeHandle } from "../shared/resize-handle";
import { TerminalScreen } from "../terminal/terminal-page";
import { InBeside } from "./beside-button";
import { besideWidthCss, useBesideTab, useBesideWidth, useScope } from "./frame";
import { PaneTabBar } from "./pane-tab-bar";
import { BESIDE_WIDTH, useFrameStore } from "./store";

function Content({ tab }: { tab: Tab }) {
  const { pathname, suffix } = splitTabUrl(tab.url);
  const [, , page, id = ""] = pathname.split("/");
  const params = new URLSearchParams(suffix.split("#")[0]);
  if (page === "terminal") return <TerminalScreen key={id} termId={decodeURIComponent(id)} params={params} />;
  if (page === "file") return <FileScreen key={tab.id} params={params} />;
  if (page === "diffs") return <DiffsPage key={tab.id} />;
  if ((page === "issues" || page === "review") && id) {
    return <IssueReviewPage key={tab.id} issueId={decodeURIComponent(id)} />;
  }
  // Browser pages are rendered in `BrowserHost` directly over `[data-pane-body="right"]`.
  return null;
}

export function BesidePane() {
  const { t } = useT("window");
  const tab = useBesideTab();
  const width = useBesideWidth();
  const scope = useScope();
  const setWidth = useFrameStore((state) => state.setBesideWidth);
  if (!tab) return null;
  return (
    <InBeside.Provider value>
      <aside
        data-slot="window-beside"
        data-beside-pane
        data-window-pane
        aria-label={t(($) => $.beside.label)}
        className="relative flex min-h-0 shrink-0 flex-col rounded-page border border-page-border bg-page-canvas duration-200 ease-ui-out motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-8"
        style={{ width: besideWidthCss(width) }}
      >
        <ResizeHandle
          label={t(($) => $.beside.resize)}
          edge="left"
          width={width}
          min={320}
          max={1600}
          initial={BESIDE_WIDTH}
          onResize={(next) => setWidth(scope, next)}
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-page">
          <PaneTabBar pane="right" />
          <div data-pane-body="right" className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <Content tab={tab} />
          </div>
        </div>
      </aside>
    </InBeside.Provider>
  );
}

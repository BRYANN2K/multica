import { lazy, Suspense, useMemo } from "react";
import { CircleDot } from "@multica/ui/icons";
import { registerHostNav, type HostNavPage } from "@multica/views/extensions";
import { useT } from "@multica/views/i18n";

const Count = lazy(() => import("./free-count").then((m) => ({ default: m.FreeCount })));

function Badge() {
  return (
    <Suspense fallback={null}>
      <Count />
    </Suspense>
  );
}

function usePages(): readonly HostNavPage[] {
  const { t } = useT("workbench");
  return useMemo(
    () => [
      {
        path: "tracker",
        label: t(($) => $.tickets.title),
        icon: CircleDot,
        keywords: ["Linear", "GitHub", ...t(($) => $.settings.words.tickets).split(",").map((word) => word.trim())],
        Badge,
      },
    ],
    [t],
  );
}

export const registerTracker = () => registerHostNav(usePages);

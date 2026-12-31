import { Suspense } from "react";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";
import type { HostNavPage } from "./host-nav";

/** A host's badge is a detail of its row: one that fails, or whose chunk does not load, shows nothing. */
export function HostNavBadge({ Badge }: { Badge: NonNullable<HostNavPage["Badge"]> }) {
  return (
    <ErrorBoundary fallback={() => null}>
      <Suspense fallback={null}>
        <Badge />
      </Suspense>
    </ErrorBoundary>
  );
}

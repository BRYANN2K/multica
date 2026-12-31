"use client";

import { Suspense } from "react";
import { FactoryPage } from "@multica/views/factory";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";
import { useIssueViewUrlSync } from "../../../../platform/use-issue-view-url-sync";

function IssueViewUrlSync() {
  // useSearchParams requires a Suspense boundary in the app router.
  useIssueViewUrlSync({ scope_type: "workspace" });
  return null;
}

export default function Page() {
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <IssueViewUrlSync />
      </Suspense>
      {/* The factory page reads the address, which needs a Suspense boundary here. */}
      <Suspense fallback={null}>
        <FactoryPage />
      </Suspense>
    </ErrorBoundary>
  );
}

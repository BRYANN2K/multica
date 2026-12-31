"use client";

import { Suspense, use } from "react";
import { FactoryPage } from "@multica/views/factory";
import { ErrorBoundary } from "@multica/ui/components/common/error-boundary";
import { useIssueViewUrlSync } from "../../../../../../platform/use-issue-view-url-sync";

function IssueViewUrlSync({ projectId }: { projectId: string }) {
  // useSearchParams requires a Suspense boundary in the app router.
  useIssueViewUrlSync({ scope_type: "project", scope_id: projectId });
  return null;
}

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        <IssueViewUrlSync projectId={id} />
      </Suspense>
      <FactoryPage projectId={id} />
    </ErrorBoundary>
  );
}

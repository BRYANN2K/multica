import { lazy, type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { IssueViewUrlSync } from "@/platform/issue-view-tabs";

const FactoryPage = lazy(() => import("@multica/views/factory").then((m) => ({ default: m.FactoryPage })));

export function ProjectFactoryPage({ lead }: { lead?: ReactNode }) {
  const { id } = useParams<{ id: string }>();

  if (!id) return null;
  return (
    <IssueViewUrlSync scope={{ scope_type: "project", scope_id: id }}>
      <FactoryPage projectId={id} lead={lead} />
    </IssueViewUrlSync>
  );
}

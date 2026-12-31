import { useParams } from "react-router-dom";
import { FactoryPage } from "@multica/views/factory";
import { IssueViewUrlSync } from "@/platform/issue-view-tabs";

export function ProjectFactoryPage() {
  const { id } = useParams<{ id: string }>();

  if (!id) return null;
  return (
    <IssueViewUrlSync scope={{ scope_type: "project", scope_id: id }}>
      <FactoryPage projectId={id} />
    </IssueViewUrlSync>
  );
}

import type { ComponentProps } from "react";
import { InboxPage as SharedInboxPage } from "@multica/views/inbox";
import { PlanOrInbox } from "@multica/views/projects/plan";
import { IssueDetail } from "@multica/views/issues/components";
import { StudioInbox } from "@multica/views/window/inbox";
import { useStudioFrame } from "@/fork/studio/routes";
import { IssueBrowserFrame } from "./issue-detail-page";

function renderIssueDetail(props: ComponentProps<typeof IssueDetail>) {
  return <IssueBrowserFrame key={props.issueId} routeId={props.issueId}>
    {(onOpenBrowser) => <IssueDetail {...props} onOpenBrowser={onOpenBrowser} />}
  </IssueBrowserFrame>;
}

export function InboxPage() {
  const studio = useStudioFrame();
  const inbox = <SharedInboxPage renderIssueDetail={renderIssueDetail} />;
  return studio ? <StudioInbox inbox={inbox} /> : <PlanOrInbox inbox={inbox} />;
}

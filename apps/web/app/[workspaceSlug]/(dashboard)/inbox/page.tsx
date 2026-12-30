"use client";

import { InboxPage } from "@multica/views/inbox";
import { PlanOrInbox } from "@multica/views/projects/plan";

export default function PlanRoute() {
  return <PlanOrInbox inbox={<InboxPage />} />;
}

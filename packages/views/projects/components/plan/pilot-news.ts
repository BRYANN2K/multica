// What is new since the person left: their unread notifications, one row per
// task. What a decision above already says is not said a second time.

import { groupInboxItemsByIssue, inboxItemTarget } from "@multica/core/inbox/group";
import { isInboxItemSnoozed } from "@multica/core/inbox/snooze";
import type { InboxItem } from "@multica/core/types";
import type { NewsRow } from "./pilot-groups";
import type { Decision } from "./pilot-model";

/** A person spoke to the reader: shown even when the task waits above. */
const SPOKEN = new Set<string>(["mentioned", "new_comment", "doc_comment", "doc_mentioned"]);

export function newsRows(inbox: readonly InboxItem[], decisions: readonly Decision[], now = Date.now()): NewsRow[] {
  const issues = new Set(decisions.flatMap((d) => d.issueId ?? []));
  const notices = new Set(decisions.flatMap((d) => d.notice?.id ?? []));
  const unread = inbox.filter(
    (item) =>
      !item.archived &&
      !item.read &&
      !isInboxItemSnoozed(item, now) &&
      !notices.has(item.id) &&
      (!item.issue_id || !issues.has(item.issue_id) || (item.actor_type === "member" && SPOKEN.has(item.type) && !!inboxItemTarget(item))),
  );
  const count = new Map<string, number>();
  for (const item of unread) count.set(item.issue_id ?? item.id, (count.get(item.issue_id ?? item.id) ?? 0) + 1);
  return groupInboxItemsByIssue(unread).map((item) => ({ item, count: count.get(item.issue_id ?? item.id) ?? 1 }));
}

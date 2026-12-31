// What is new since the person left: their unread notifications, one row per
// task. What a decision above already says is not said a second time.

import { groupInboxItemsByIssue, inboxItemTarget } from "@multica/core/inbox/group";
import { isInboxItemSnoozed } from "@multica/core/inbox/snooze";
import type { InboxItem } from "@multica/core/types";
import type { NewsRow } from "./pilot-groups";
import type { Decision } from "./pilot-model";

/** A person spoke to the reader: shown even when the task waits above. */
const SPOKEN = new Set<string>(["mentioned", "new_comment", "doc_comment", "doc_mentioned"]);

/** Its words name the reader. */
const NAMING = new Set<string>(["mentioned", "doc_mentioned"]);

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
  const named = new Map<string, InboxItem>();
  for (const item of unread) {
    const key = item.issue_id ?? item.id;
    count.set(key, (count.get(key) ?? 0) + 1);
    const last = named.get(key);
    if (NAMING.has(item.type) && (!last || item.created_at > last.created_at)) named.set(key, item);
  }
  // A mention stands for its task even under newer news, and comes first.
  const rows = groupInboxItemsByIssue(unread).map((item): NewsRow => {
    const key = item.issue_id ?? item.id;
    const mention = named.get(key);
    return { item: mention ?? item, count: count.get(key) ?? 1, ...(mention && { named: true }) };
  });
  return rows.sort((a, b) => Number(!!b.named) - Number(!!a.named));
}

/** What became of the environment a task would be tried in. */

import type { IssueEnvironment, IssueEnvironmentsResponse } from "@multica/core/types";
import { exitCode, isLive } from "../../issues/components/environment-model";

export type PreviewState =
  | { kind: "none" | "starting" }
  | { kind: "live"; live: IssueEnvironment[] }
  | { kind: "failed"; error: string; excerpt: string }
  /** The machine never answered the start. */
  | { kind: "unanswered" }
  | { kind: "expired" | "stopped" };

/** A page a person can open: what is live and answers on a web address. */
export const hasPage = (env: IssueEnvironment) => env.kind !== "app" && /^https?:\/\//i.test(env.url);

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

export function previewState(data: Partial<IssueEnvironmentsResponse> & Pick<IssueEnvironmentsResponse, "environments">): PreviewState {
  const live = data.environments.filter(isLive);
  // A running one with a page first, the newest of them.
  if (live.length > 0) {
    return {
      kind: "live",
      live: [...live].sort(
        (a, b) =>
          Number(b.state === "running" && hasPage(b)) - Number(a.state === "running" && hasPage(a)) ||
          Number(hasPage(b)) - Number(hasPage(a)) ||
          time(b.started_at) - time(a.started_at),
      ),
    };
  }
  if (data.pending_starts?.some((start) => start.status === "pending")) return { kind: "starting" };
  // Else the last thing that happened says what to tell.
  const ended = [...data.environments].sort((a, b) => time(b.ended_at) - time(a.ended_at))[0];
  const refused = [...(data.failed_starts ?? [])].sort((a, b) => time(b.completed_at ?? b.created_at) - time(a.completed_at ?? a.created_at))[0];
  if (refused && time(refused.completed_at ?? refused.created_at) >= time(ended?.ended_at)) {
    return refused.status === "expired" ? { kind: "unanswered" } : { kind: "failed", error: refused.error ?? "", excerpt: "" };
  }
  if (!ended) return { kind: "none" };
  if (ended.detail === "expired") return { kind: "expired" };
  const code = exitCode(ended);
  const crashed = ended.state === "exited" && (code === null ? !!ended.excerpt : code !== 0);
  return crashed ? { kind: "failed", error: ended.detail, excerpt: ended.excerpt } : { kind: "stopped" };
}

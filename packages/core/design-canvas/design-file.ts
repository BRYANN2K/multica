/**
 * The file of a repository that holds a project's design rules, and what a
 * pull request proposes to change in it. Read from the project's own resources
 * and the pull request's own files, never supposed.
 */
import type { GitHubDiffFile, GithubRepoResourceRef, ProjectResource } from "../types";
import { sanitizeCanvasText } from "./sanitize";

/** Used by a repository that names no file of its own. */
export const DEFAULT_DESIGN_FILE = "DESIGN.md";

const MAX_LENGTH = 255;

/** Same verdict as cleanDesignFile in server/internal/handler/project_resource.go. */
export function designFileHasError(value: string): boolean {
  const file = value.trim();
  if (!file) return false;
  return (
    new TextEncoder().encode(file).length > MAX_LENGTH ||
    /[\\\p{Cc}]/u.test(file) ||
    file.split("/").some((part) => part === "" || part === "." || part === "..")
  );
}

export type RepoResource = ProjectResource & { resource_ref: GithubRepoResourceRef };

export interface DesignFile {
  resource: RepoResource;
  path: string;
}

/** `owner/name` of a repository's address, lowercase, whatever its form. */
function repoName(url: string): string {
  const path = /^[^/]+@[^:/]+:(.+)$/.exec(url.trim())?.[1] ?? URL.parse(url.trim())?.pathname ?? "";
  return path
    .replace(/^\/+|\/+$/g, "")
    .replace(/\.git$/i, "")
    .toLowerCase();
}

/**
 * The design file of a project: in the repository of the task's pull request
 * when the project links it, else in the first repository that names one, else
 * in its first repository.
 */
export function designFileOf(
  resources: readonly ProjectResource[],
  pull?: { repo_owner: string; repo_name: string } | null,
): DesignFile | null {
  const repos = resources
    .filter(
      (r): r is RepoResource =>
        r.resource_type === "github_repo" && typeof (r.resource_ref as { url?: unknown }).url === "string",
    )
    .sort((a, b) => a.position - b.position);
  const own = pull ? `${pull.repo_owner}/${pull.repo_name}`.toLowerCase() : null;
  const resource =
    (own ? repos.find((r) => repoName(r.resource_ref.url) === own) : undefined) ??
    repos.find((r) => r.resource_ref.design_file) ??
    repos[0];
  return resource ? { resource, path: resource.resource_ref.design_file?.trim() || DEFAULT_DESIGN_FILE } : null;
}

/** Where a file can be read on GitHub, or null for a repository hosted elsewhere. */
export function githubFileUrl(repoUrl: string, path: string, ref = "HEAD"): string | null {
  const host = /^[^/]+@([^:/]+):/.exec(repoUrl.trim())?.[1] ?? URL.parse(repoUrl.trim())?.hostname;
  const name = repoName(repoUrl);
  if (host?.toLowerCase() !== "github.com" || name.split("/").length !== 2) return null;
  return `https://github.com/${name}/blob/${[ref, path].map((s) => s.split("/").map(encodeURIComponent).join("/")).join("/")}`;
}

export type FileChange = "added" | "changed" | "removed" | "unchanged";

/** What a pull request does to a file, from the files it lists. */
export function fileChange(files: readonly GitHubDiffFile[], path: string): { change: FileChange; file?: GitHubDiffFile } {
  const file = files.find((f) => f.filename === path) ?? files.find((f) => f.previous_filename === path);
  if (!file) return { change: "unchanged" };
  const gone = file.status === "removed" || file.filename !== path;
  return { change: gone ? "removed" : file.status === "added" ? "added" : "changed", file };
}

const MARK = /^\s*(?:[-*+]|\d+[.)])\s+/;
const NOT_A_RULE = /^\s*(?:#{1,6}\s|\|?\s*:?-{3,}|```|~~~|<!--)|^\s*$/;

/**
 * The rules a patch adds to the design file: each list item, table row or
 * paragraph it adds, without titles. The words are the file's own.
 */
export function proposedRules(patch: string | undefined): string[] {
  const rules: string[] = [];
  let open = false;
  for (const line of (patch ?? "").split("\n")) {
    if (!line.startsWith("+")) {
      // A deleted line sits between the added ones of the same paragraph.
      if (!line.startsWith("-")) open = false;
      continue;
    }
    const text = line.slice(1);
    if (NOT_A_RULE.test(text)) {
      open = false;
      continue;
    }
    const clean = sanitizeCanvasText(text.replace(MARK, "").replace(/^\s*\||\|\s*$/g, "").replace(/\*\*|`/g, ""), 300);
    if (!clean) continue;
    if (open && !MARK.test(text) && !/^\s*\|/.test(text)) rules[rules.length - 1] += ` ${clean}`;
    else rules.push(clean);
    open = true;
  }
  return rules;
}

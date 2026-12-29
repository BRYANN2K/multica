// The files of the open pull requests of a repository, and which one is built
// on which. Read from this computer's copy, and nothing is written.

import { isGenerated, type OpenPullFiles } from "@multica/core/projects/open-pulls";
import { runGit } from "./git";
import { readPulls } from "./pulls";
import { isIn } from "./train-git";

/** Files the repository itself calls generated, in its `.gitattributes`. */
async function declaredGenerated(root: string, sha: string, paths: string[]): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  // An older git cannot read attributes from a commit: the usual names still count.
  const out = await runGit(root, ["check-attr", `--source=${sha}`, "-z", "--stdin", "linguist-generated"], { input: `${paths.join("\0")}\0` }).catch(() => "");
  const fields = out.split("\0");
  const found = new Set<string>();
  for (let i = 0; i + 2 < fields.length; i += 3) if (["set", "true"].includes(fields[i + 2]!)) found.add(fields[i]!);
  return found;
}

/** `repo` is `owner/name`. Those whose code is not here are left out. */
export async function readOpenPulls(repo: string, numbers: number[]): Promise<OpenPullFiles[]> {
  const { root, pulls } = await readPulls(
    repo,
    numbers.map((number) => ({ number, branch: null, open: true, additions: 0, deletions: 0, changedFiles: 0 })),
  );
  const read = await Promise.all(
    pulls.flatMap((pull) =>
      pull.ok
        ? [
            (async () => {
              const paths = pull.files.map(({ path }) => path).filter((path) => !isGenerated(path));
              const declared = await declaredGenerated(root, pull.headSha, paths);
              return { number: pull.number, head: pull.headSha, files: paths.filter((path) => !declared.has(path)) };
            })(),
          ]
        : [],
    ),
  );
  return Promise.all(
    read.map(async ({ number, head, files }) => {
      const mine = new Set(files);
      // Only one that shares files can matter to the order.
      const near = read.filter((other) => other.number !== number && other.head !== head && other.files.some((path) => mine.has(path)));
      const under = await Promise.all(near.map((other) => isIn(root, other.head, head)));
      return { number, files, builtOn: near.filter((_, i) => under[i]).map((other) => other.number) };
    }),
  );
}

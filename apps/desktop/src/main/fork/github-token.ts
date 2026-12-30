import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { TERMINAL_PATH } from "./terminal-targets";

const run = promisify(execFile);

/** The token of whoever is signed in to `gh` on this machine. Fails when nobody is. */
export async function readGitHubToken(): Promise<string> {
  const { stdout } = await run("gh", ["auth", "token", "--hostname", "github.com"], {
    timeout: 8000,
    env: { ...process.env, PATH: TERMINAL_PATH, GH_PROMPT_DISABLED: "1" },
  });
  return stdout.trim();
}

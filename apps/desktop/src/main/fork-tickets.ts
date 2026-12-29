// Keeps the keys of the trackers, and answers the window with their tickets.
// No key ever reaches the window: it only learns who is connected.

import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { ipcMain, safeStorage } from "electron";
import {
  FORK_TICKET_ACCOUNTS,
  FORK_TICKET_CHOICES,
  FORK_TICKET_COMMENT,
  FORK_TICKET_CONNECT,
  FORK_TICKET_OPEN,
  FORK_TICKET_READ,
  FORK_TICKET_SEARCH,
  FORK_TICKET_TAKE,
  FORK_TICKET_UPDATE,
  type ForkTicket,
  type ForkTicketAccounts,
  type ForkTicketPatch,
  type ForkTicketRef,
  type ForkTicketsOpen,
  type ForkTicketsOpenRequest,
  type ForkTicketsRead,
} from "../shared/fork-tickets";
import { TERMINAL_PATH } from "./fork/terminal-targets";
import { GitHub } from "./fork/tickets-github";
import { Linear } from "./fork/tickets-linear";

const run = promisify(execFile);
const KEY_PATH = join(homedir(), ".multica", "linear-key");
/** Signing in or out of `gh` is noticed after this long. */
const GITHUB_MS = 5 * 60_000;

let linear: { account: ForkTicketAccounts["linear"]; client: Linear } | null = null;
let github: Promise<{ account: ForkTicketAccounts["github"]; client: GitHub } | null> | null = null;

async function savedKey(): Promise<string> {
  try {
    return safeStorage.decryptString(await readFile(KEY_PATH));
  } catch {
    return "";
  }
}

async function getLinear() {
  if (linear) return linear;
  const key = await savedKey();
  if (!key) return null;
  const client = new Linear(key);
  linear = { account: await client.account(), client };
  return linear;
}

async function openGitHub() {
  try {
    const { stdout } = await run("gh", ["auth", "token", "--hostname", "github.com"], {
      timeout: 8000,
      env: { ...process.env, PATH: TERMINAL_PATH, GH_PROMPT_DISABLED: "1" },
    });
    const client = new GitHub(stdout.trim());
    return { account: await client.account(), client };
  } catch {
    return null;
  }
}

function getGitHub() {
  if (!github) {
    github = openGitHub();
    setTimeout(() => (github = null), GITHUB_MS).unref();
  }
  return github;
}

async function accounts(): Promise<ForkTicketAccounts> {
  let linearError: string | null = null;
  const [first, second] = await Promise.all([
    getLinear().catch((error: Error) => {
      linearError = error.message;
      return null;
    }),
    getGitHub(),
  ]);
  return { linear: first?.account ?? null, linearError, github: second?.account ?? null };
}

async function connectLinear(raw: string): Promise<ForkTicketAccounts> {
  const key = raw.trim();
  if (key) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("This computer cannot keep a key safely");
    const client = new Linear(key);
    linear = { account: await client.account(), client };
    await mkdir(dirname(KEY_PATH), { recursive: true });
    await writeFile(KEY_PATH, safeStorage.encryptString(key), { mode: 0o600 });
  } else {
    linear = null;
    await rm(KEY_PATH, { force: true });
  }
  return accounts();
}

async function clientOf({ provider }: ForkTicketRef): Promise<Linear | GitHub> {
  const found = provider === "linear" ? await getLinear() : provider === "github" ? await getGitHub() : null;
  if (!found) throw new Error(`Connect ${provider === "linear" ? "Linear" : provider === "github" ? "GitHub" : "Jira"} first`);
  return found.client;
}

async function read(refs: ForkTicketRef[]): Promise<ForkTicketsRead> {
  const result: ForkTicketsRead = { tickets: [], errors: {} };
  await Promise.all(
    [...Map.groupBy(refs, ({ provider }) => provider)].map(async ([provider, group]) => {
      if (provider === "jira") return;
      try {
        const found = provider === "linear" ? await getLinear() : await getGitHub();
        if (found) result.tickets.push(...(await found.client.read(group.map(({ id }) => id))));
      } catch (error) {
        result.errors[provider] = error instanceof Error ? error.message : String(error);
      }
    }),
  );
  return result;
}

async function open({ repos, hiddenTeams }: ForkTicketsOpenRequest): Promise<ForkTicketsOpen> {
  const result: ForkTicketsOpen = { tickets: [], errors: {}, unread: [], cut: [] };
  const part = async (provider: "linear" | "github", list: () => Promise<Partial<ForkTicketsOpen> | null>) => {
    try {
      const found = await list();
      result.tickets.push(...(found?.tickets ?? []));
      result.unread.push(...(found?.unread ?? []));
      result.cut.push(...(found?.cut ?? []));
    } catch (error) {
      result.errors[provider] = error instanceof Error ? error.message : String(error);
    }
  };
  await Promise.all([
    part("linear", async () => {
      const found = await getLinear();
      return found?.account ? found.client.open(found.account.id, hiddenTeams) : null;
    }),
    part("github", async () => {
      const found = repos.length > 0 ? await getGitHub() : null;
      return found?.account ? found.client.open(found.account.name, repos) : null;
    }),
  ]);
  return result;
}

async function take(ref: ForkTicketRef): Promise<ForkTicket> {
  const { linear: person, github: login } = await accounts();
  const client = await clientOf(ref);
  const assigneeId = ref.provider === "linear" ? person?.id : login?.name;
  const [ticket] = await client.read([ref.id]);
  const waits = ticket?.state.kind === "backlog" || ticket?.state.kind === "todo";
  const started = waits ? (await client.choices(ref.id)).states.find(({ kind }) => kind === "in_progress") : undefined;
  return client.update(ref.id, { assigneeId, stateId: started?.id });
}

export function setupForkTickets(): void {
  ipcMain.handle(FORK_TICKET_ACCOUNTS, (_event, again?: boolean) => {
    if (again) github = null;
    return accounts();
  });
  ipcMain.handle(FORK_TICKET_CONNECT, (_event, key: string) => connectLinear(key));
  ipcMain.handle(FORK_TICKET_READ, (_event, refs: ForkTicketRef[]) => read(refs));
  ipcMain.handle(FORK_TICKET_CHOICES, async (_event, ref: ForkTicketRef) => (await clientOf(ref)).choices(ref.id));
  ipcMain.handle(FORK_TICKET_UPDATE, async (_event, ref: ForkTicketRef, patch: ForkTicketPatch) =>
    (await clientOf(ref)).update(ref.id, patch),
  );
  ipcMain.handle(FORK_TICKET_COMMENT, async (_event, ref: ForkTicketRef, body: string) =>
    (await clientOf(ref)).comment(ref.id, body),
  );
  ipcMain.handle(FORK_TICKET_OPEN, (_event, request: ForkTicketsOpenRequest) => open(request));
  ipcMain.handle(FORK_TICKET_TAKE, (_event, ref: ForkTicketRef) => take(ref));
  ipcMain.handle(FORK_TICKET_SEARCH, async (_event, query: string) => (await getLinear())?.client.search(query) ?? []);
}

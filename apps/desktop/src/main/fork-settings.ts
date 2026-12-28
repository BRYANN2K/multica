// Keeps what a person chose about the workbench, and tells every window.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { BrowserWindow, ipcMain, session } from "electron";
import {
  FORK_BROWSER_CLEAR,
  FORK_BROWSER_SITES,
  FORK_SETTINGS_EVENT,
  FORK_SETTINGS_GET,
  FORK_SETTINGS_SET,
  readForkSettings,
  type ForkSettings,
} from "../shared/fork-settings";
import { PREVIEW_PARTITION } from "./preview-capture";

const PATH = join(homedir(), ".multica", "workbench.json");

let settings: ForkSettings | null = null;

/** Read at once: a link is clicked and an agent calls at any moment. */
export function forkSettings(): ForkSettings {
  if (!settings) {
    let saved: unknown = null;
    try {
      if (existsSync(PATH)) saved = JSON.parse(readFileSync(PATH, "utf-8"));
    } catch (error) {
      console.warn("[workbench] settings could not be read", error);
    }
    settings = readForkSettings(saved);
  }
  return settings;
}

function save(patch: Partial<ForkSettings>): ForkSettings {
  const next = readForkSettings({ ...forkSettings(), ...patch });
  mkdirSync(dirname(PATH), { recursive: true });
  writeFileSync(`${PATH}.new`, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(`${PATH}.new`, PATH);
  settings = next;
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(FORK_SETTINGS_EVENT, next);
  return next;
}

export function setupForkSettings(): void {
  const browser = () => session.fromPartition(PREVIEW_PARTITION);
  ipcMain.handle(FORK_SETTINGS_GET, () => forkSettings());
  ipcMain.handle(FORK_SETTINGS_SET, (_event, patch: Partial<ForkSettings>) => save(patch));
  ipcMain.handle(FORK_BROWSER_SITES, async () => {
    const sites = (await browser().cookies.get({})).map(({ domain = "" }) => domain.replace(/^\.|^www\./g, ""));
    return [...new Set(sites.filter(Boolean))].sort();
  });
  ipcMain.handle(FORK_BROWSER_CLEAR, async () => {
    await browser().clearStorageData();
    await browser().clearCache();
  });
}

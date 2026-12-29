// Notes taken on the pages of the browser, one file per tab. They outlive the
// tab and the app, until they are sent or deleted.

import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ForkBrowserTabAnnotation } from "../../shared/fork-workbench";

/** Nobody can come back to a closed tab this old. */
const KEEP_MS = 90 * 24 * 60 * 60_000;

const isNote = (value: unknown): value is ForkBrowserTabAnnotation => {
  const { id, note, selector } = (value ?? {}) as Record<string, unknown>;
  return [id, note, selector].every((part) => typeof part === "string");
};

export class BrowserNotes {
  private readonly saving = new Map<string, Promise<void>>();

  constructor(private readonly folder: string) {}

  async read(tabId: string): Promise<ForkBrowserTabAnnotation[]> {
    const file = this.fileOf(tabId);
    if (!file) return [];
    await this.saving.get(tabId);
    try {
      const saved: unknown = JSON.parse(await readFile(file, "utf-8"));
      const now = new Date();
      await utimes(file, now, now);
      return Array.isArray(saved) ? saved.filter(isNote) : [];
    } catch {
      return [];
    }
  }

  /** One at a time per tab, so the last list given is the one that stays. */
  save(tabId: string, notes: ForkBrowserTabAnnotation[]): Promise<void> {
    const file = this.fileOf(tabId);
    if (!file) return Promise.resolve();
    const before = this.saving.get(tabId) ?? Promise.resolve();
    const saving = before
      .catch(() => {})
      .then(async () => {
        if (!notes.length) return rm(file, { force: true });
        await mkdir(this.folder, { recursive: true });
        // Written beside it first: a crash never leaves half a file.
        await writeFile(`${file}.new`, JSON.stringify(notes), { mode: 0o600 });
        await rename(`${file}.new`, file);
      });
    this.saving.set(tabId, saving);
    return saving;
  }

  async forgetOld(now = Date.now()): Promise<void> {
    for (const name of await readdir(this.folder).catch(() => [])) {
      const file = join(this.folder, name);
      const info = await stat(file).catch(() => null);
      if (info && now - info.mtimeMs > KEEP_MS) await rm(file, { force: true });
    }
  }

  private fileOf(tabId: string): string | null {
    return /^[\w-]{1,80}$/.test(tabId) ? join(this.folder, `${tabId}.json`) : null;
  }
}

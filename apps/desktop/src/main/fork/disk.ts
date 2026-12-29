// Room left on the disk that holds the person's files and the agents' checkouts.

import { statfs } from "node:fs/promises";
import { homedir, hostname } from "node:os";

/** This computer's name and its free space in percent, null when it cannot be read: unknown is not full. */
export async function readDisk(path = homedir()): Promise<{ name: string; freePercent: number | null }> {
  const name = hostname().replace(/\.local$/, "");
  try {
    const { bavail, blocks } = await statfs(path);
    return { name, freePercent: blocks > 0 ? (bavail / blocks) * 100 : null };
  } catch {
    return { name, freePercent: null };
  }
}

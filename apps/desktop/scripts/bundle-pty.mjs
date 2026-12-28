#!/usr/bin/env node
// Copies node-pty (its JavaScript and the prebuilt binary of one
// platform/arch) into apps/desktop/resources/node-pty/, where the main process
// loads it from. Same arrangement as the speech engine: `asarUnpack:
// resources/**` keeps the files on disk in packaged builds.
//
// The npm package ships N-API prebuilds, so nothing is compiled. It does lose
// the executable bit of macOS's `spawn-helper`, without which every spawn
// fails; staging it here is where that gets fixed.

import { chmod, cp, mkdir, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktopRoot = resolve(here, "..");
const destDir = join(desktopRoot, "resources", "node-pty");

function argValue(flag, fallback) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? fallback : process.argv[index + 1];
}

const target = `${argValue("--target-platform", process.platform)}-${argValue("--target-arch", process.arch)}`;

async function main() {
  const require = createRequire(join(desktopRoot, "package.json"));
  const sourceDir = dirname(require.resolve("node-pty/package.json"));
  const prebuild = join(sourceDir, "prebuilds", target);
  await stat(prebuild).catch(() => {
    throw new Error(`node-pty has no prebuilt binary for ${target}`);
  });
  await rm(destDir, { recursive: true, force: true });
  await mkdir(join(destDir, "prebuilds"), { recursive: true });
  for (const name of ["package.json", "LICENSE"]) await cp(join(sourceDir, name), join(destDir, name));
  await cp(join(sourceDir, "lib"), join(destDir, "lib"), {
    recursive: true,
    filter: (path) => !/\.(test\.js|map)$/.test(path),
  });
  await cp(prebuild, join(destDir, "prebuilds", target), {
    recursive: true,
    filter: (path) => !path.endsWith(".pdb"),
  });
  const helper = join(destDir, "prebuilds", target, "spawn-helper");
  await chmod(helper, 0o755).catch(() => {
    // Only macOS has one.
  });
  console.log(`[bundle-pty] node-pty ${target} → resources/node-pty`);
}

main().catch(async (err) => {
  await rm(destDir, { recursive: true, force: true });
  // The rest of the app works without terminals; they report why they can't open.
  console.warn(`[bundle-pty] ${err instanceof Error ? err.message : String(err)} — terminals will be unavailable.`);
});

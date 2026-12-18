import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

// Folder shared with the csgo container. While the flag file exists, the
// csgo container's entrypoint waits instead of starting srcds.
const STATE_DIR = process.env.STATE_DIR || "/state";
const STOP_FLAG = path.join(STATE_DIR, "stopped");

export async function isStopped(): Promise<boolean> {
  try {
    await stat(STOP_FLAG);
    return true;
  } catch {
    return false;
  }
}

export async function markStopped(): Promise<void> {
  await mkdir(STATE_DIR, { recursive: true });
  await writeFile(STOP_FLAG, `stopped from the dashboard at ${new Date().toISOString()}\n`);
}

export async function clearStopped(): Promise<void> {
  await rm(STOP_FLAG, { force: true });
}

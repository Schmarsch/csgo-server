import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { isWorkshopId, type WorkshopMap } from "@/lib/server";

// Saved Workshop maps: one JSON object, { "<workshop id>": "<name>" }.
// Lives in the state folder so it survives rebuilding the dashboard.
const STATE_DIR = process.env.STATE_DIR || "/state";
const FILE = path.join(STATE_DIR, "workshop-maps.json");

type Store = Record<string, string>;

// A missing file means "nothing saved yet". Anything else that goes wrong is
// an error: treating it as empty would overwrite the saved maps on next save.
async function read(): Promise<Store> {
  let text: string;
  try {
    text = await readFile(FILE, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${FILE} is not valid JSON. Fix or delete it.`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error(`${FILE} must look like { "123456789": "Map name" }.`);
  }
  return data as Store;
}

function toList(store: Store): WorkshopMap[] {
  return Object.entries(store)
    .filter(([id, name]) => isWorkshopId(id) && typeof name === "string")
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// One change at a time, so two quick saves can't overwrite each other.
let pending: Promise<unknown> = Promise.resolve();

function update(change: (store: Store) => void): Promise<WorkshopMap[]> {
  const result = pending.then(async () => {
    const store = await read();
    change(store);
    // Write a temp file, then rename: a crash can't leave half a file behind.
    await mkdir(STATE_DIR, { recursive: true });
    await writeFile(`${FILE}.tmp`, `${JSON.stringify(store, null, 2)}\n`);
    await rename(`${FILE}.tmp`, FILE);
    return toList(store);
  });
  pending = result.catch(() => {});
  return result;
}

export async function listWorkshopMaps(): Promise<WorkshopMap[]> {
  return toList(await read());
}

/** Add a map, or rename it if the ID is already saved. */
export function saveWorkshopMap(id: string, name: string): Promise<WorkshopMap[]> {
  return update((store) => {
    store[id] = name;
  });
}

export function removeWorkshopMap(id: string): Promise<WorkshopMap[]> {
  return update((store) => {
    delete store[id];
  });
}

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

// Small key-value stores: one JSON object per file in the state folder, so
// they survive rebuilding the dashboard and can be edited by hand.
const STATE_DIR = process.env.STATE_DIR || "/state";

export type JsonObject = Record<string, unknown>;

export function jsonStore(fileName: string, example: string) {
  // The folder is outside the project: nothing for the bundler to include.
  const file = path.join(/*turbopackIgnore: true*/ STATE_DIR, fileName);

  // A missing file means "nothing saved yet". Anything else that goes wrong is
  // an error: treating it as empty would overwrite the saved data on next save.
  async function read(): Promise<JsonObject> {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw err;
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(`${file} is not valid JSON. Fix or delete it.`);
    }
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      throw new Error(`${file} must look like ${example}.`);
    }
    return data as JsonObject;
  }

  // One change at a time, so two quick saves can't overwrite each other.
  let pending: Promise<unknown> = Promise.resolve();

  function update(change: (store: JsonObject) => void): Promise<JsonObject> {
    const result = pending.then(async () => {
      const store = await read();
      change(store);
      // Write a temp file, then rename: a crash can't leave half a file behind.
      await mkdir(STATE_DIR, { recursive: true });
      await writeFile(`${file}.tmp`, `${JSON.stringify(store, null, 2)}\n`);
      await rename(`${file}.tmp`, file);
      return store;
    });
    pending = result.catch(() => {});
    return result;
  }

  return { read, update };
}

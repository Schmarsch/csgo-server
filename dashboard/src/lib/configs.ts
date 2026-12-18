import { jsonStore, type JsonObject } from "@/lib/json-store";
import type { SavedConfig } from "@/lib/server";

// Saved configs: { "<name>": ["<command>", "<command>"] }.
const store = jsonStore("configs.json", `{ "My config": ["mp_freezetime 1"] }`);

function toList(data: JsonObject): SavedConfig[] {
  return Object.entries(data)
    .filter(
      (e): e is [string, string[]] =>
        Array.isArray(e[1]) && e[1].every((c) => typeof c === "string"),
    )
    .map(([name, commands]) => ({ name, commands }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export class NameTakenError extends Error {}

export async function listConfigs(): Promise<SavedConfig[]> {
  return toList(await store.read());
}

/** Add a config, or replace the one called `previous` (which may rename it). */
export async function saveConfig(
  { name, commands }: SavedConfig,
  previous?: string,
): Promise<SavedConfig[]> {
  return toList(
    await store.update((data) => {
      if (name !== previous && Object.hasOwn(data, name)) {
        throw new NameTakenError(`There is already a config called “${name}”.`);
      }
      if (previous !== undefined) delete data[previous];
      data[name] = commands;
    }),
  );
}

export async function removeConfig(name: string): Promise<SavedConfig[]> {
  return toList(
    await store.update((data) => {
      delete data[name];
    }),
  );
}

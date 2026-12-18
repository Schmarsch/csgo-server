import { jsonStore, type JsonObject } from "@/lib/json-store";
import { isWorkshopId, type WorkshopMap } from "@/lib/server";

// Saved Workshop maps: { "<workshop id>": "<name>" }.
const store = jsonStore("workshop-maps.json", `{ "123456789": "Map name" }`);

function toList(data: JsonObject): WorkshopMap[] {
  return Object.entries(data)
    .filter((e): e is [string, string] => isWorkshopId(e[0]) && typeof e[1] === "string")
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listWorkshopMaps(): Promise<WorkshopMap[]> {
  return toList(await store.read());
}

/** Add a map, or rename it if the ID is already saved. */
export async function saveWorkshopMap(id: string, name: string): Promise<WorkshopMap[]> {
  return toList(
    await store.update((data) => {
      data[id] = name;
    }),
  );
}

export async function removeWorkshopMap(id: string): Promise<WorkshopMap[]> {
  return toList(
    await store.update((data) => {
      delete data[id];
    }),
  );
}

// Builds src/lib/commands.json: the console commands the dashboard suggests.
//
// 1. In the server console:  cvarlist log cvarlist.txt
// 2. Copy csgo/cvarlist.txt from the server folder to the repo root.
// 3. node dashboard/scripts/build-commands.mjs [path/to/cvarlist.txt]
//
// Run it again after adding plugins, so their commands show up too.
// Current values are left out on purpose: they go stale, and could be secret.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const input = process.argv[2] ?? fileURLToPath(new URL("../../cvarlist.txt", import.meta.url));
const output = fileURLToPath(new URL("../src/lib/commands.json", import.meta.url));

const text = (await readFile(input, "utf8")).replace(/\r\n?/g, "\n");

// srcds doesn't escape quotes or line breaks in help texts, so this is not
// quite CSV. A new entry starts with "name","value", at the start of a line.
const entries = text.split(/^(?="[^"\n]+","[^"\n]*",)/m).slice(1); // drops the header
const ENTRY = /^"([^"\n]+)","[^"\n]*",((?:(?:"[A-Z_]+")?,)+)"([\s\S]*)"\s*$/;

const commands = new Map();
const skipped = [];
for (const entry of entries) {
  const m = entry.match(ENTRY);
  if (!m) {
    skipped.push(entry.slice(0, 80));
    continue;
  }
  const [, name, flags, rawHelp] = m;
  const help = rawHelp.replace(/\s+/g, " ").trim();
  commands.set(name, {
    name,
    ...(help && { help }),
    ...(flags.includes('"CHEAT"') && { cheat: true }),
  });
}

if (commands.size === 0) throw new Error(`No commands found in ${input}.`);
const list = [...commands.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
await writeFile(output, `[\n${list.map((c) => JSON.stringify(c)).join(",\n")}\n]\n`);
console.log(`${list.length} commands written to ${output}`);
if (skipped.length) console.warn(`${skipped.length} entries not understood:\n${skipped.join("\n")}`);

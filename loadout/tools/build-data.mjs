// Builds loadout/builder/data.json for the loadout builder page.
//
//   node loadout/tools/build-data.mjs
//
// Skin lists come from the skin plugins themselves (kgns weapons + gloves),
// so the page offers exactly what the server can show. Names of weapons,
// float ranges, rarity colours and image links come from ByMykel/CSGO-API
// (MIT license). Images are hosted by Steam.
//
// Options (all optional):
//   --weapons-cfg <path|url>   kgns weapons_english.cfg
//   --gloves-cfg <path|url>    kgns gloves_english.cfg
//   --skins <path|url>         ByMykel skins.json
//   --out <path>               output file

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1]]);
    return acc;
  }, []),
);

const SOURCES = {
  weaponsCfg:
    args["weapons-cfg"] ??
    "https://raw.githubusercontent.com/kgns/weapons/master/addons/sourcemod/configs/weapons/weapons_english.cfg",
  glovesCfg:
    args["gloves-cfg"] ??
    "https://raw.githubusercontent.com/kgns/gloves/master/addons/sourcemod/configs/gloves/gloves_english.cfg",
  skins:
    args.skins ?? "https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/skins.json",
};
const OUT = args.out ?? path.join(here, "..", "builder", "data.json");
const IMG_BASE = "https://community.akamai.steamstatic.com/economy/image/";

// Order of the weapons plugin's weapon list (g_WeaponClasses). The index is
// what goes into the code, so this must match loadout.sp exactly.
const WEAPON_LIST = [
  "awp", "ak47", "m4a1", "m4a1_silencer", "deagle", "usp_silencer", "hkp2000", "glock", "elite",
  "p250", "cz75a", "fiveseven", "tec9", "revolver", "nova", "xm1014", "mag7", "sawedoff",
  "m249", "negev", "mp9", "mac10", "mp7", "ump45", "p90", "bizon", "famas", "galilar",
  "ssg08", "aug", "sg556", "scar20", "g3sg1", "knife_karambit", "knife_m9_bayonet", "bayonet",
  "knife_survival_bowie", "knife_butterfly", "knife_flip", "knife_push", "knife_tactical", "knife_falchion", "knife_gut",
  "knife_ursus", "knife_gypsy_jackknife", "knife_stiletto", "knife_widowmaker", "mp5sd", "knife_css", "knife_cord",
  "knife_canis", "knife_outdoor", "knife_skeleton",
];

const CATEGORIES = {
  Pistols: ["glock", "hkp2000", "usp_silencer", "p250", "elite", "fiveseven", "tec9", "cz75a", "deagle", "revolver"],
  SMGs: ["mac10", "mp9", "mp7", "mp5sd", "ump45", "p90", "bizon"],
  Rifles: ["galilar", "famas", "ak47", "m4a1", "m4a1_silencer", "ssg08", "aug", "sg556", "awp", "g3sg1", "scar20"],
  Heavy: ["nova", "xm1014", "sawedoff", "mag7", "m249", "negev"],
};

async function load(src) {
  if (/^https?:\/\//.test(src)) {
    const res = await fetch(src);
    if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
    return res.text();
  }
  return readFile(src, "utf8");
}

// Minimal Valve KeyValues parser: quoted keys/values, { }, // comments.
function parseKeyValues(text) {
  const tokens = [];
  const re = /"((?:[^"\\]|\\.)*)"|([{}])|\/\/[^\n]*|\s+/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) tokens.push({ s: m[1] });
    else if (m[2]) tokens.push(m[2]);
  }
  let i = 0;
  function block() {
    const entries = [];
    while (i < tokens.length && tokens[i] !== "}") {
      const key = tokens[i++].s;
      if (tokens[i] === "{") {
        i++;
        entries.push([key, block()]);
        i++; // }
      } else {
        entries.push([key, tokens[i++].s]);
      }
    }
    return entries;
  }
  return block();
}

const get = (entries, key) => entries.find(([k]) => k === key)?.[1];

const [weaponsCfg, glovesCfg, skinsJson] = await Promise.all([
  load(SOURCES.weaponsCfg),
  load(SOURCES.glovesCfg),
  load(SOURCES.skins),
]);
const skins = JSON.parse(skinsJson);

// Index the dataset by weapon class + paint index, and by glove defindex + paint.
const byWeapon = new Map();
const weaponNames = new Map();
for (const s of skins) {
  if (!s.image?.startsWith(IMG_BASE)) continue;
  const entry = {
    img: s.image.slice(IMG_BASE.length),
    rarity: s.rarity?.color ?? "#b0c3d9",
    min: s.min_float ?? 0,
    max: s.max_float ?? 1,
    stattrak: Boolean(s.stattrak),
  };
  byWeapon.set(`${s.weapon.id}:${s.paint_index}`, entry);
  byWeapon.set(`def${s.weapon.weapon_id}:${s.paint_index}`, entry);
  if (s.category?.name === "Gloves") byWeapon.set(`glovepaint:${s.paint_index}`, entry);
  if (s.weapon.id.startsWith("weapon_")) weaponNames.set(s.weapon.id, s.weapon.name);
}

// Weapon skins from the weapons plugin.
const [, skinEntries] = parseKeyValues(weaponsCfg)[0]; // "Skins"
const perWeapon = new Map(WEAPON_LIST.map((c) => [c, []]));
let missing = 0;
for (const [name, body] of skinEntries) {
  const paint = Number(get(body, "index"));
  const classes = (get(body, "classes") ?? "").split(";").filter(Boolean);
  for (const cls of classes) {
    const col = cls.replace(/^weapon_/, "");
    if (!perWeapon.has(col)) continue;
    const info = byWeapon.get(`${cls}:${paint}`);
    if (!info) {
      missing++;
      continue;
    }
    perWeapon.get(col).push([paint, name, info.img, info.rarity, info.min, info.max]);
  }
}

const category = (col) =>
  col.startsWith("knife") || col === "bayonet"
    ? "Knives"
    : Object.keys(CATEGORIES).find((c) => CATEGORIES[c].includes(col));
const order = (col) => {
  const cat = category(col);
  return cat === "Knives" ? 0 : CATEGORIES[cat].indexOf(col);
};

const weapons = WEAPON_LIST.map((col, i) => ({
  i,
  cls: `weapon_${col}`,
  name: weaponNames.get(`weapon_${col}`) ?? col,
  cat: category(col),
  skins: perWeapon.get(col).sort((a, b) => a[1].localeCompare(b[1])),
})).sort((a, b) => a.cat.localeCompare(b.cat) || order(a.cls.slice(7)) - order(b.cls.slice(7)) || a.name.localeCompare(b.name));

// Gloves from the gloves plugin.
const [, gloveGroups] = parseKeyValues(glovesCfg)[0]; // "Gloves"
const gloves = [];
for (const [name, body] of gloveGroups) {
  const def = Number(get(body, "index"));
  const list = [];
  for (const [skinName, skinBody] of body) {
    if (!Array.isArray(skinBody)) continue;
    const paint = Number(get(skinBody, "index"));
    // The gloves plugin also offers some patterns on a sibling glove model
    // (Hydra <-> Bloodhound). Those aren't official items, so borrow the
    // image of the same pattern from the other glove.
    const info = byWeapon.get(`def${def}:${paint}`) ?? byWeapon.get(`glovepaint:${paint}`);
    if (!info) {
      missing++;
      continue;
    }
    list.push([paint, skinName, info.img, info.rarity, info.min, info.max]);
  }
  gloves.push({ def, name, skins: list.sort((a, b) => a[1].localeCompare(b[1])) });
}
gloves.sort((a, b) => a.name.localeCompare(b.name));

const data = {
  generated: new Date().toISOString().slice(0, 10),
  imgBase: IMG_BASE,
  weapons,
  gloves,
};
await writeFile(OUT, JSON.stringify(data));

const weaponSkins = weapons.reduce((n, w) => n + w.skins.length, 0);
const gloveSkins = gloves.reduce((n, g) => n + g.skins.length, 0);
console.log(
  `${weapons.length} weapons with ${weaponSkins} skins, ${gloves.length} glove types with ${gloveSkins} skins` +
    (missing ? `, ${missing} entries without data skipped` : ""),
);
console.log(`written to ${OUT}`);

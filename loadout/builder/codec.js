// Loadout code format, version 1.
//
// The SourceMod plugin (loadout/plugin/loadout.sp) decodes exactly this
// format. Change both together.
//
// Bytes:
//   [0]          version (1)
//   records...   until the last 2 bytes
//   [-2], [-1]   Fletcher-16 checksum of everything before it (sum2, sum1)
//
// Records (first byte = tag):
//   0..52        weapon skin; tag = index into the weapons plugin's weapon list
//                paint  u16 big-endian
//                wear   u8   0..100 (= float 0.00..1.00), bit 7 = StatTrak
//                seed   u16 big-endian, 0xFFFF = random
//   0xF0         knife type: u8 (weapon list index 33..52, 0 = default, 0xFF = random)
//   0xF1 / 0xF2  gloves for T / CT: defindex u16, paint u16, wear u8 (0..100)
//   0xF3         spawn weapons (deathmatch): primary u8, secondary u8
//                (weapon list index, 0xFF = none)
//   0xF4         loadout slots: u8 bit mask, bit n = SLOT_CHOICES[n].alt
//                instead of .def (e.g. M4A1-S instead of M4A4)
//
// The byte string is base64url encoded (no padding) and split into parts of
// at most PART_LEN characters, sent as:  !lo <part>/<total> <data>

export const VERSION = 1;
export const PART_LEN = 100;
export const TAG_KNIFE = 0xf0;
export const TAG_GLOVES_T = 0xf1;
export const TAG_GLOVES_CT = 0xf2;
export const TAG_SPAWN = 0xf3;
export const SPAWN_NONE = 0xff;
export const TAG_SLOTS = 0xf4;

// Buy-menu slots that hold two weapons. A legacy server has no inventory and
// always hands out `def`; with the bit set the plugin hands out `alt`.
// Same order as g_SlotDefault / g_SlotAlt in the plugin.
export const SLOT_CHOICES = [
  { slot: "CT rifle", def: "M4A4", alt: "M4A1-S" },
  { slot: "CT starting pistol", def: "P2000", alt: "USP-S" },
  { slot: "CT pistol", def: "Five-SeveN", alt: "CZ75-Auto" },
  { slot: "T pistol", def: "Tec-9", alt: "CZ75-Auto" },
  { slot: "Heavy pistol", def: "Desert Eagle", alt: "R8 Revolver" },
  { slot: "SMG", def: "MP7", alt: "MP5-SD" },
];
export const SLOTS_MASK = (1 << SLOT_CHOICES.length) - 1;
export const SEED_RANDOM = 0xffff;
export const KNIFE_DEFAULT = 0;
export const KNIFE_RANDOM = 0xff;
export const MAX_WEAPON_INDEX = 52;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function fletcher16(bytes) {
  let s1 = 0;
  let s2 = 0;
  for (const b of bytes) {
    s1 = (s1 + b) % 255;
    s2 = (s2 + s1) % 255;
  }
  return [s2, s1];
}

export function toBase64Url(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = i + 2 < bytes.length ? 4 : i + 1 < bytes.length ? 3 : 2;
    for (let c = 0; c < chars; c++) out += B64[(n >> (18 - 6 * c)) & 63];
  }
  return out;
}

export function fromBase64Url(str) {
  const bytes = [];
  let buf = 0;
  let bits = 0;
  for (const ch of str) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error(`Invalid character "${ch}" in code`);
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buf >> bits) & 0xff);
    }
  }
  return bytes;
}

const clampWear = (f) => Math.max(0, Math.min(100, Math.round(Number(f) * 100)));

/**
 * loadout = {
 *   weapons: [{ index, paint, float, seed|null, stattrak }],
 *   knife: null | 0 | 33..52 | "random",
 *   glovesT: null | { def, paint, float },
 *   glovesCT: null | { def, paint, float },
 *   spawn: undefined | { primary: index|null, secondary: index|null },
 *   slots: undefined | bit mask (see SLOT_CHOICES),
 * }
 * When spawn is given (even with both null), the server replaces the
 * player's spawn weapons with it; when it's left out they stay unchanged.
 */
export function encode(loadout) {
  const b = [VERSION];
  const u16 = (n) => b.push((n >> 8) & 0xff, n & 0xff);

  for (const w of loadout.weapons ?? []) {
    if (!Number.isInteger(w.index) || w.index < 0 || w.index > MAX_WEAPON_INDEX) {
      throw new Error(`Bad weapon index ${w.index}`);
    }
    b.push(w.index);
    u16(w.paint);
    b.push(clampWear(w.float) | (w.stattrak ? 0x80 : 0));
    u16(w.seed == null ? SEED_RANDOM : Math.max(0, Math.min(1000, w.seed)));
  }
  if (loadout.knife != null) {
    b.push(TAG_KNIFE, loadout.knife === "random" ? KNIFE_RANDOM : loadout.knife);
  }
  for (const [tag, g] of [
    [TAG_GLOVES_T, loadout.glovesT],
    [TAG_GLOVES_CT, loadout.glovesCT],
  ]) {
    if (!g) continue;
    b.push(tag);
    u16(g.def);
    u16(g.paint);
    b.push(clampWear(g.float));
  }
  if (loadout.spawn) {
    const slot = (v) => (v == null ? SPAWN_NONE : v);
    b.push(TAG_SPAWN, slot(loadout.spawn.primary), slot(loadout.spawn.secondary));
  }
  if (loadout.slots != null) {
    if (!Number.isInteger(loadout.slots) || loadout.slots & ~SLOTS_MASK) {
      throw new Error(`Bad loadout slots ${loadout.slots}`);
    }
    b.push(TAG_SLOTS, loadout.slots);
  }
  b.push(...fletcher16(b));
  return toBase64Url(b);
}

export function decode(code) {
  const b = fromBase64Url(code.trim());
  if (b.length < 3) throw new Error("Code is too short");
  const body = b.slice(0, -2);
  const [c2, c1] = fletcher16(body);
  if (c2 !== b[b.length - 2] || c1 !== b[b.length - 1]) {
    throw new Error("Checksum mismatch: the code is incomplete or mistyped");
  }
  if (body[0] !== VERSION) throw new Error(`Unsupported code version ${body[0]}`);

  const out = { weapons: [], knife: null, glovesT: null, glovesCT: null };
  let i = 1;
  const need = (n) => {
    if (i + n > body.length) throw new Error("Code ends in the middle of an entry");
  };
  const u16 = () => (body[i++] << 8) | body[i++];
  while (i < body.length) {
    const tag = body[i++];
    if (tag <= MAX_WEAPON_INDEX) {
      need(5);
      const paint = u16();
      const wear = body[i++];
      const seed = u16();
      out.weapons.push({
        index: tag,
        paint,
        float: (wear & 0x7f) / 100,
        stattrak: (wear & 0x80) !== 0,
        seed: seed === SEED_RANDOM ? null : seed,
      });
    } else if (tag === TAG_KNIFE) {
      need(1);
      const k = body[i++];
      out.knife = k === KNIFE_RANDOM ? "random" : k;
    } else if (tag === TAG_GLOVES_T || tag === TAG_GLOVES_CT) {
      need(5);
      const g = { def: u16(), paint: u16(), float: body[i++] / 100 };
      if (tag === TAG_GLOVES_T) out.glovesT = g;
      else out.glovesCT = g;
    } else if (tag === TAG_SPAWN) {
      need(2);
      const p = body[i++];
      const s = body[i++];
      out.spawn = { primary: p === SPAWN_NONE ? null : p, secondary: s === SPAWN_NONE ? null : s };
    } else if (tag === TAG_SLOTS) {
      need(1);
      const v = body[i++];
      if (v & ~SLOTS_MASK) throw new Error("Unknown loadout slot choice");
      out.slots = v;
    } else {
      throw new Error(`Unknown entry type ${tag}`);
    }
  }
  return out;
}

/** Split a code into chat commands: "!lo 1/3 xxxx" */
export function toCommands(code, prefix = "!lo") {
  const parts = [];
  for (let i = 0; i < code.length; i += PART_LEN) parts.push(code.slice(i, i + PART_LEN));
  return parts.map((p, i) => `${prefix} ${i + 1}/${parts.length} ${p}`);
}

/** Join chat commands (or bare parts) back into one code, in order. */
export function fromCommands(text) {
  const parts = [];
  let total = 0;
  for (const line of text.split(/\r?\n|;/)) {
    const m = line.trim().match(/^(?:[!/]lo|sm_lo)?\s*(\d+)\/(\d+)\s+([A-Za-z0-9_-]+)$/);
    if (!m) continue;
    const n = Number(m[2]);
    if (total && n !== total) throw new Error("Parts from different codes are mixed");
    total = n;
    parts[Number(m[1]) - 1] = m[3];
  }
  if (total === 0) return text.trim();
  for (let i = 0; i < total; i++) {
    if (parts[i] == null) throw new Error("Some parts are missing");
  }
  return parts.slice(0, total).join("");
}

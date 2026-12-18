// Round-trip tests for the loadout code format: node loadout/tools/codec.test.mjs
import assert from "node:assert/strict";
import * as c from "../builder/codec.js";

// base64url against Node's own implementation
for (let n = 0; n < 50; n++) {
  const bytes = Array.from({ length: n }, (_, i) => (i * 97 + n * 13) & 0xff);
  const ours = c.toBase64Url(bytes);
  assert.equal(ours, Buffer.from(bytes).toString("base64url"), `encode len ${n}`);
  assert.deepEqual(c.fromBase64Url(ours), bytes, `decode len ${n}`);
}

// full loadout round trip
const full = {
  weapons: [
    { index: 1, paint: 1238, float: 0.07, seed: 661, stattrak: true },   // AK-47
    { index: 0, paint: 344, float: 0.0, seed: null, stattrak: false },   // AWP
    { index: 33, paint: 415, float: 0.01, seed: 0, stattrak: true },     // Karambit
    { index: 52, paint: 65535 - 1, float: 1.0, seed: 1000, stattrak: false },
  ],
  knife: 33,
  glovesT: { def: 5035, paint: 10057, float: 0.15 },
  glovesCT: { def: 5030, paint: 10018, float: 0.3 },
};
const code = c.encode(full);
assert.deepEqual(c.decode(code), full);

// spawn weapons: set, cleared, and left out
const withSpawn = { ...full, spawn: { primary: 1, secondary: 11 } };
assert.deepEqual(c.decode(c.encode(withSpawn)), withSpawn);
const cleared = { ...full, spawn: { primary: null, secondary: null } };
assert.deepEqual(c.decode(c.encode(cleared)), cleared);
assert.equal(c.decode(code).spawn, undefined);

// loadout slots: none, all, and left out; bad values rejected
for (const slots of [0, 1, 0b101010, c.SLOTS_MASK]) {
  const withSlots = { ...full, slots };
  assert.deepEqual(c.decode(c.encode(withSlots)), withSlots, `slots ${slots}`);
}
assert.equal(c.decode(code).slots, undefined);
assert.throws(() => c.encode({ ...full, slots: c.SLOTS_MASK + 1 }));
assert.throws(() => c.encode({ ...full, slots: 1.5 }));
assert.equal(c.SLOT_CHOICES.length, 6);

// every weapon slot (worst case size) still splits into chat-sized commands
const all = { weapons: [], knife: "random", glovesT: full.glovesT, glovesCT: full.glovesCT, spawn: { primary: 1, secondary: 11 }, slots: c.SLOTS_MASK };
for (let i = 0; i <= 52; i++) all.weapons.push({ index: i, paint: 1000 + i, float: 0.5, seed: 500, stattrak: i % 2 === 0 });
const big = c.encode(all);
const cmds = c.toCommands(big);
for (const cmd of cmds) assert.ok(cmd.length <= 120, `command too long: ${cmd.length}`);
assert.equal(c.fromCommands(cmds.join("\n")), big);
assert.equal(c.fromCommands(c.toCommands(big, "sm_lo").join("; ")), big);
assert.deepEqual(c.decode(c.fromCommands([...cmds].reverse().join("\n"))), all);
console.log(`worst case: ${big.length} chars, ${cmds.length} chat commands, longest ${Math.max(...cmds.map((x) => x.length))} chars`);

// corruption is detected
const broken = code.slice(0, 10) + (code[10] === "A" ? "B" : "A") + code.slice(11);
assert.throws(() => c.decode(broken), /Checksum|Unknown|ends/);
assert.throws(() => c.decode(code.slice(0, -4)));
assert.throws(() => c.fromCommands("!lo 1/2 AAAA"), /missing/);

// clamping
assert.equal(c.decode(c.encode({ weapons: [{ index: 3, paint: 1, float: 7, seed: 5000 }] })).weapons[0].float, 1);
assert.equal(c.decode(c.encode({ weapons: [{ index: 3, paint: 1, float: 0.5, seed: 5000 }] })).weapons[0].seed, 1000);

console.log("all codec tests passed");

import { encode, decode, toCommands, fromCommands, SLOT_CHOICES } from "./codec.js";

const STORAGE_KEY = "csgo-loadout-v1";
const CATEGORIES = ["Pistols", "SMGs", "Rifles", "Heavy", "Knives", "Gloves"];
// Console command, not chat: pasting into the chat doesn't work for everyone.
const COMMAND_PREFIX = "sm_lo";

let data = null;
const weaponsByIndex = new Map();
const glovesByDef = new Map();

// What the player picked. Weapon keys are indexes into the skin plugin's weapon list.
let state = emptyState();
// What the page is showing right now.
const view = { cat: "Rifles", weapon: null, glove: null, team: "both", search: "" };

function emptyState() {
  return {
    weapons: {},
    knife: null,
    gloves: { T: null, CT: null },
    spawn: { primary: null, secondary: null },
    // Loadout slots, bit n = SLOT_CHOICES[n].alt (e.g. M4A1-S instead of M4A4)
    slots: 0,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === "class") el.className = value;
    else if (key === "style") el.style.cssText = value;
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
  return el;
}

const $ = (id) => document.getElementById(id);
const imgUrl = (img, size = "256fx192f") => `${data.imgBase}${img}/${size}`;
const round2 = (n) => Math.round(n * 100) / 100;

function wearName(f) {
  if (f < 0.07) return "Factory New";
  if (f < 0.15) return "Minimal Wear";
  if (f < 0.38) return "Field-Tested";
  if (f < 0.45) return "Well-Worn";
  return "Battle-Scarred";
}

function floatRange(skin) {
  const min = Math.ceil(skin[4] * 100) / 100;
  const max = Math.max(min, Math.floor(skin[5] * 100) / 100);
  return { min, max };
}

const skinOf = (weapon, paint) => weapon.skins.find((s) => s[0] === paint);
const gloveSkinOf = (glove, paint) => glove.skins.find((s) => s[0] === paint);
const isKnife = (weapon) => weapon.cat === "Knives";
// Spawn weapon slot of a weapon: pistols are secondary, everything else but knives primary.
const spawnSlot = (weapon) => (isKnife(weapon) ? null : weapon.cat === "Pistols" ? "secondary" : "primary");

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable (private mode); the page still works.
  }
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (saved && typeof saved === "object") {
      const empty = emptyState();
      state = {
        ...empty,
        ...saved,
        gloves: { ...empty.gloves, ...saved.gloves },
        spawn: { ...empty.spawn, ...saved.spawn },
        slots: Number.isInteger(saved.slots) ? saved.slots : 0,
      };
    }
  } catch {
    state = emptyState();
  }
}

function changed() {
  save();
  renderList();
  renderSlots();
  renderSummary();
  $("output").hidden = true;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderTabs() {
  $("tabs").replaceChildren(
    ...CATEGORIES.map((cat) =>
      h(
        "button",
        {
          role: "tab",
          "aria-selected": String(view.cat === cat),
          onclick: () => {
            view.cat = cat;
            view.search = "";
            $("search").value = "";
            if (cat === "Gloves") {
              view.weapon = null;
              view.glove = view.glove ?? data.gloves[0].def;
            } else {
              view.glove = null;
              const first = data.weapons.find((w) => w.cat === cat);
              view.weapon = first.i;
            }
            renderAll();
          },
        },
        cat,
      ),
    ),
  );
}

function renderList() {
  const list = $("weapon-list");
  if (view.cat === "Gloves") {
    list.replaceChildren(
      ...data.gloves.map((g) => {
        const used = state.gloves.T?.def === g.def || state.gloves.CT?.def === g.def;
        return h(
          "li",
          { class: used ? "has" : "" },
          h(
            "button",
            {
              class: view.glove === g.def ? "active" : "",
              onclick: () => {
                view.glove = g.def;
                renderAll();
              },
            },
            h("span", { class: "dot" }),
            g.name,
          ),
        );
      }),
    );
    return;
  }
  list.replaceChildren(
    ...data.weapons
      .filter((w) => w.cat === view.cat)
      .map((w) =>
        h(
          "li",
          { class: state.weapons[w.i] ? "has" : "" },
          h(
            "button",
            {
              class: view.weapon === w.i ? "active" : "",
              onclick: () => {
                view.weapon = w.i;
                renderAll();
              },
            },
            h("span", { class: "dot" }),
            w.name,
            isKnife(w) && state.knife === w.i ? h("span", { class: "carry" }, "carried") : null,
            state.spawn.primary === w.i || state.spawn.secondary === w.i
              ? h("span", { class: "carry" }, "spawn")
              : null,
          ),
        ),
      ),
  );
}

function skinCard({ img, name, rarity, selected, onclick }) {
  return h(
    "button",
    { class: `skin${selected ? " selected" : ""}`, style: rarity ? `--rarity:${rarity}` : "", onclick, title: name },
    img ? h("img", { src: imgUrl(img), alt: "", loading: "lazy" }) : h("div", { class: "noimg" }, "No skin"),
    h("span", {}, name),
  );
}

function renderGrid() {
  const grid = $("grid");
  const q = view.search.trim().toLowerCase();
  const match = (name) => !q || name.toLowerCase().includes(q);

  if (view.cat === "Gloves") {
    const glove = glovesByDef.get(view.glove);
    $("picker-title").textContent = glove.name;
    const teams = view.team === "both" ? ["T", "CT"] : [view.team];
    const isSelected = (paint) => teams.every((t) => state.gloves[t]?.def === glove.def && state.gloves[t]?.paint === paint);
    const cards = [
      skinCard({
        name: "Default gloves",
        selected: teams.every((t) => !state.gloves[t]),
        onclick: () => {
          for (const t of teams) state.gloves[t] = null;
          changed();
          renderGrid();
          renderEditor();
        },
      }),
      ...glove.skins
        .filter((s) => match(s[1]))
        .map((s) =>
          skinCard({
            img: s[2],
            name: s[1],
            rarity: s[3],
            selected: isSelected(s[0]),
            onclick: () => {
              const { min, max } = floatRange(s);
              for (const t of teams) {
                const prev = state.gloves[t]?.float;
                const f = prev == null ? min : Math.min(max, Math.max(min, prev));
                state.gloves[t] = { def: glove.def, paint: s[0], float: f };
              }
              changed();
              renderGrid();
              renderEditor();
            },
          }),
        ),
    ];
    grid.replaceChildren(...cards);
    return;
  }

  const weapon = weaponsByIndex.get(view.weapon);
  $("picker-title").textContent = weapon.name;
  const current = state.weapons[weapon.i];
  const skins = weapon.skins.filter((s) => match(s[1]));
  grid.replaceChildren(
    skinCard({
      name: isKnife(weapon) ? "Vanilla (no skin)" : "Default (no skin)",
      selected: !current,
      onclick: () => {
        delete state.weapons[weapon.i];
        changed();
        renderGrid();
        renderEditor();
      },
    }),
    ...skins.map((s) =>
      skinCard({
        img: s[2],
        name: s[1],
        rarity: s[3],
        selected: current?.paint === s[0],
        onclick: () => {
          const { min, max } = floatRange(s);
          const prev = state.weapons[weapon.i];
          state.weapons[weapon.i] = {
            paint: s[0],
            float: prev ? Math.min(max, Math.max(min, prev.float)) : min,
            seed: prev?.seed ?? null,
            stattrak: prev?.stattrak ?? false,
          };
          // Skinning a knife usually means you want to carry it.
          if (isKnife(weapon) && (state.knife == null || state.knife === 0)) state.knife = weapon.i;
          changed();
          renderGrid();
          renderEditor();
        },
      }),
    ),
    skins.length === 0 && q ? h("p", { class: "empty" }, "No skins match your search.") : null,
  );
}

function floatField(value, range, oninput) {
  const label = h("span", {}, `${value.toFixed(2)} · ${wearName(value)}`);
  const input = h("input", {
    type: "range",
    min: range.min,
    max: range.max,
    step: "0.01",
    value,
    "aria-label": "Float",
    oninput: (e) => {
      const f = round2(Number(e.target.value));
      label.textContent = `${f.toFixed(2)} · ${wearName(f)}`;
      oninput(f);
    },
  });
  return h(
    "div",
    { class: "field" },
    h("div", { class: "label" }, h("span", {}, "Float (wear)"), label),
    input,
    h("div", { class: "label" }, h("span", {}, range.min.toFixed(2)), h("span", {}, range.max.toFixed(2))),
  );
}

function renderEditor() {
  const box = $("editor");

  if (view.cat === "Gloves") {
    const glove = glovesByDef.get(view.glove);
    const teams = view.team === "both" ? ["T", "CT"] : [view.team];
    const sel = state.gloves[teams[0]];
    const skin = sel && sel.def === glove.def ? gloveSkinOf(glove, sel.paint) : null;
    const children = [
      h("h2", {}, "Gloves"),
      h(
        "div",
        { class: "segmented", role: "group", "aria-label": "Team" },
        ...[
          ["both", "Both teams"],
          ["T", "T"],
          ["CT", "CT"],
        ].map(([key, label]) =>
          h(
            "button",
            {
              "aria-pressed": String(view.team === key),
              onclick: () => {
                view.team = key;
                renderGrid();
                renderEditor();
              },
            },
            label,
          ),
        ),
      ),
      h("p", { class: "hint" }, "Choose which team the next glove you click is for."),
    ];
    if (skin) {
      children.push(
        h("img", { class: "editor-img", src: imgUrl(skin[2], "512fx384f"), alt: "" }),
        h("h3", {}, `${glove.name} | ${skin[1]}`),
        floatField(sel.float, floatRange(skin), (f) => {
          for (const t of teams) if (state.gloves[t]?.def === glove.def) state.gloves[t].float = f;
          changed();
        }),
      );
    }
    box.replaceChildren(...children);
    box.hidden = false;
    return;
  }

  const weapon = weaponsByIndex.get(view.weapon);
  const sel = state.weapons[weapon.i];
  const skin = sel ? skinOf(weapon, sel.paint) : null;
  const children = [];

  if (isKnife(weapon)) {
    children.push(
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          checked: state.knife === weapon.i,
          onchange: (e) => {
            state.knife = e.target.checked ? weapon.i : null;
            changed();
          },
        }),
        `Carry the ${weapon.name}`,
      ),
      h("p", { class: "hint" }, "Only the knife you carry is used in-game. Skins for other knives are kept for later."),
    );
  }

  if (skin) {
    children.unshift(
      h("img", { class: "editor-img", src: imgUrl(skin[2], "512fx384f"), alt: "" }),
      h("h3", {}, `${weapon.name} | ${skin[1]}`),
    );
    children.push(
      floatField(sel.float, floatRange(skin), (f) => {
        sel.float = f;
        changed();
      }),
      h(
        "div",
        { class: "field" },
        h("label", { for: "seed" }, h("span", {}, "Pattern seed"), h("span", {}, "0–1000, empty = random")),
        h("input", {
          id: "seed",
          type: "number",
          min: 0,
          max: 1000,
          step: 1,
          placeholder: "random",
          value: sel.seed ?? "",
          oninput: (e) => {
            const v = e.target.value === "" ? null : Math.max(0, Math.min(1000, Math.trunc(Number(e.target.value))));
            sel.seed = Number.isFinite(v) ? v : null;
            changed();
          },
        }),
      ),
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          checked: sel.stattrak,
          onchange: (e) => {
            sel.stattrak = e.target.checked;
            changed();
          },
        }),
        "StatTrak™",
      ),
    );
  }

  const slot = spawnSlot(weapon);
  if (slot) {
    if (!skin) children.push(h("h3", {}, weapon.name));
    children.push(
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          checked: state.spawn[slot] === weapon.i,
          onchange: (e) => {
            state.spawn[slot] = e.target.checked ? weapon.i : null;
            changed();
          },
        }),
        `Spawn with the ${weapon.name} (deathmatch)`,
      ),
      h(
        "p",
        { class: "hint" },
        `${slot === "primary" ? "One primary weapon" : "One pistol"}, for both teams. Players can turn it off in-game with !sw.`,
      ),
    );
  }

  box.replaceChildren(...children);
  box.hidden = children.length === 0;
}

function renderSlots() {
  $("slots").replaceChildren(
    ...SLOT_CHOICES.map((choice, n) => {
      const alt = (state.slots & (1 << n)) !== 0;
      const option = (useAlt, label) =>
        h(
          "button",
          {
            "aria-pressed": String(alt === useAlt),
            onclick: () => {
              state.slots = useAlt ? state.slots | (1 << n) : state.slots & ~(1 << n);
              changed();
            },
          },
          label,
        );
      return h(
        "li",
        {},
        h("span", { class: "grow" }, choice.slot),
        h("div", { class: "segmented", role: "group", "aria-label": choice.slot }, option(false, choice.def), option(true, choice.alt)),
      );
    }),
  );
}

function summaryItem(title, sub, onremove) {
  return h(
    "li",
    {},
    h("div", { class: "grow" }, h("div", {}, title), sub ? h("div", { class: "sub" }, sub) : null),
    h("button", { class: "small ghost", "aria-label": `Remove ${title}`, onclick: onremove }, "✕"),
  );
}

function renderSummary() {
  const items = [];
  for (const w of data.weapons) {
    const sel = state.weapons[w.i];
    if (!sel) continue;
    const skin = skinOf(w, sel.paint);
    const parts = [`${sel.float.toFixed(2)} ${wearName(sel.float)}`];
    if (sel.seed != null) parts.push(`seed ${sel.seed}`);
    if (sel.stattrak) parts.push("StatTrak");
    items.push(
      summaryItem(`${w.name} | ${skin ? skin[1] : `#${sel.paint}`}`, parts.join(" · "), () => {
        delete state.weapons[w.i];
        changed();
        renderGrid();
        renderEditor();
      }),
    );
  }
  if (state.knife != null) {
    const name =
      state.knife === "random" ? "Random" : state.knife === 0 ? "Default" : weaponsByIndex.get(state.knife)?.name;
    items.push(
      summaryItem(`Knife: ${name}`, null, () => {
        state.knife = null;
        changed();
        renderEditor();
      }),
    );
  }
  if (state.spawn.primary != null || state.spawn.secondary != null) {
    const names = [state.spawn.primary, state.spawn.secondary]
      .filter((v) => v != null)
      .map((i) => weaponsByIndex.get(i)?.name ?? `#${i}`);
    items.push(
      summaryItem(`Spawn with: ${names.join(" + ")}`, "Deathmatch only · !sw turns it off", () => {
        state.spawn = { primary: null, secondary: null };
        changed();
        renderEditor();
      }),
    );
  }
  if (state.slots) {
    const names = SLOT_CHOICES.filter((_, n) => state.slots & (1 << n)).map((c) => c.alt);
    items.push(
      summaryItem(`Loadout slots: ${names.join(", ")}`, "Instead of the default weapons", () => {
        state.slots = 0;
        changed();
      }),
    );
  }
  for (const t of ["T", "CT"]) {
    const g = state.gloves[t];
    if (!g) continue;
    const glove = glovesByDef.get(g.def);
    const skin = glove && gloveSkinOf(glove, g.paint);
    items.push(
      summaryItem(
        `Gloves (${t}): ${glove?.name ?? g.def} | ${skin ? skin[1] : `#${g.paint}`}`,
        `${g.float.toFixed(2)} ${wearName(g.float)}`,
        () => {
          state.gloves[t] = null;
          changed();
          renderGrid();
          renderEditor();
        },
      ),
    );
  }
  $("summary").replaceChildren(...(items.length ? items : [h("li", { class: "empty" }, "Nothing picked yet.")]));
  $("create-btn").disabled = items.length === 0;
}

function renderAll() {
  renderTabs();
  renderList();
  renderSlots();
  renderGrid();
  renderEditor();
  renderSummary();
}

// ---------------------------------------------------------------------------
// Code output and import
// ---------------------------------------------------------------------------

function currentLoadout() {
  return {
    weapons: Object.entries(state.weapons).map(([index, w]) => ({
      index: Number(index),
      paint: w.paint,
      float: w.float,
      seed: w.seed,
      stattrak: w.stattrak,
    })),
    knife: state.knife,
    glovesT: state.gloves.T,
    glovesCT: state.gloves.CT,
    // Always sent, so unticking "Spawn with" also clears it on the server.
    spawn: { primary: state.spawn.primary ?? null, secondary: state.spawn.secondary ?? null },
    // Always sent too, so switching back to a default weapon also reaches the server.
    slots: state.slots,
  };
}

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy"), 1500);
  } catch {
    button.textContent = "Select & copy";
  }
}

function showCode() {
  const code = encode(currentLoadout());
  const commands = toCommands(code, COMMAND_PREFIX);
  const line = (cmd) => {
    const btn = h("button", { class: "small", onclick: () => copy(cmd, btn) }, "Copy");
    return h("li", {}, h("code", {}, cmd), btn);
  };
  // The console runs several commands from one line when they're separated by ";".
  const combined = commands.join("; ");
  $("commands").replaceChildren(
    line(combined),
    ...(commands.length > 1
      ? [
          h("li", { class: "hint" }, "If the long line doesn't work, paste these one at a time:"),
          ...commands.map(line),
        ]
      : []),
  );
  $("output").hidden = false;
  $("output").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function importCode(text) {
  const loadout = decode(fromCommands(text));
  const next = emptyState();
  for (const w of loadout.weapons) {
    if (!weaponsByIndex.has(w.index)) continue;
    next.weapons[w.index] = { paint: w.paint, float: w.float, seed: w.seed, stattrak: w.stattrak };
  }
  next.knife = loadout.knife;
  next.gloves.T = loadout.glovesT;
  next.gloves.CT = loadout.glovesCT;
  if (loadout.spawn) next.spawn = { ...loadout.spawn };
  if (loadout.slots != null) next.slots = loadout.slots;
  state = next;
  changed();
  renderAll();
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

async function main() {
  const res = await fetch("data.json");
  data = await res.json();
  for (const w of data.weapons) weaponsByIndex.set(w.i, w);
  for (const g of data.gloves) glovesByDef.set(g.def, g);
  $("data-date").textContent = `Skin data from ${data.generated}.`;

  restore();
  view.weapon = data.weapons.find((w) => w.cat === view.cat).i;

  $("search").addEventListener("input", (e) => {
    view.search = e.target.value;
    renderGrid();
  });
  $("create-btn").addEventListener("click", showCode);
  $("clear-btn").addEventListener("click", () => {
    if (!window.confirm("Remove everything from your loadout?")) return;
    state = emptyState();
    changed();
    renderAll();
  });

  const dialog = $("import-dialog");
  $("import-btn").addEventListener("click", () => {
    $("import-error").textContent = "";
    $("import-text").value = "";
    dialog.showModal();
  });
  $("import-confirm").addEventListener("click", (e) => {
    try {
      importCode($("import-text").value);
    } catch (err) {
      e.preventDefault();
      $("import-error").textContent = err.message;
    }
  });

  renderAll();
}

main().catch((err) => {
  document.querySelector(".layout").replaceChildren(
    h("p", { class: "error" }, `Could not load the skin data: ${err.message}`),
  );
});

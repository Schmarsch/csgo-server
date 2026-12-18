# Loadout codes

Players build a skin loadout on a web page and apply it on the server by pasting one or more short chat commands.

```mermaid
flowchart LR
    page["Loadout builder<br/>(GitHub Pages)"] -- "/lo 1/2 …<br/>/lo 2/2 …" --> chat["CS:GO chat"]
    chat --> plugin["loadout.smx"]
    plugin -- "writes skins" --> db[("skin plugin<br/>databases")]
    plugin -- "sm plugins reload" --> skins["weapons.smx / gloves.smx"]
    db --> skins
```

| Path | What it is |
|---|---|
| `builder/` | The static page: `index.html`, `app.js`, `style.css`, `codec.js` (code format), `data.json` (skin data) |
| `plugin/loadout.sp` | SourceMod plugin that applies a code (`sm_lo`, `/lo`, `!lo`) and gives spawn weapons (`!sw`) |
| `plugin/include/PTaH.inc` | PTaH header, needed to compile the plugin |
| `tools/build-data.mjs` | Regenerates `builder/data.json` |
| `tools/codec.test.mjs` | Tests for the code format |

## How it works

- The page encodes the loadout (weapon skins with float, seed and StatTrak, the knife you carry, T/CT gloves) into a compact code with a checksum, split into chat-sized parts.
- The plugin collects the parts, checks the code, writes the values into the databases of kgns **Weapons & Knives** and **Gloves** (same `storage-local` SQLite by default), then reloads those two plugins so they read the new values.
- Only the weapons in the code change; everything else, including name tags, stays as it was.

The skin list comes from the skin plugins' own config files, so the page only offers what `!ws` and `!gloves` offer. Images, float ranges and rarity colours come from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) (MIT). The images are hosted by Steam and are current renders, so a few older weapon models look slightly different in CS:GO.

## Spawn weapons (deathmatch)

On the page, any rifle/SMG/heavy weapon and any pistol can be ticked as **"Spawn with"** (one primary, one pistol, for both teams). In deathmatch the plugin gives these at every spawn, and right away when the code is applied. Other game modes aren't affected.

Players turn it on and off for themselves with **`!sw`** (or `sm_sw`); with it off, deathmatch works as normal. The choice and the switch are saved per player in the table `loadout_spawn`, in the weapons plugin's database.

Weapons are handed out through PTaH with the inventory lookup switched off, so players get exactly the weapon they picked (a legacy server has no inventory loadout, and CS:GO would otherwise give the slot's default, e.g. a P2000 instead of a USP-S).

## Loadout slots

Some buy-menu slots hold two weapons: M4A4 / M4A1-S, P2000 / USP-S, Five-SeveN / CZ75-Auto (CT), Tec-9 / CZ75-Auto (T), Desert Eagle / R8 Revolver and MP7 / MP5-SD. A legacy server has no inventory, so CS:GO always hands out the first one. Under **Loadout slots** on the page, each player picks which one they want. It's part of the code, saved per player in the table `loadout_slots`, and the plugin swaps the weapon whenever CS:GO hands out the default one: buying, round start or deathmatch. The buy menu still shows the default weapon's picture and price.

## Install the plugin

Needs SourceMod 1.12, PTaH and the two skin plugins. On the VM, from the repo folder:

```bash
SCRIPTING=/srv/csgo-server/csgo/addons/sourcemod/scripting
sudo cp loadout/plugin/loadout.sp "$SCRIPTING/"
sudo cp loadout/plugin/include/PTaH.inc "$SCRIPTING/include/"
sudo chown csgo:csgo "$SCRIPTING/loadout.sp" "$SCRIPTING/include/PTaH.inc"
sudo -u csgo sh -c "cd $SCRIPTING && ./spcomp64 loadout.sp -o ../plugins/loadout.smx"
```

Use `spcomp64`: the VM has no 32-bit libraries for `spcomp`. Then `sm plugins reload loadout` in the server console (or `load` the first time).

`plugin/include/PTaH.inc` is a copy of the header from [komashchenko/PTaH](https://github.com/komashchenko/PTaH) (GPL-3.0), needed only to compile.

## Publish the page

The workflow `.github/workflows/loadout-pages.yml` publishes `loadout/builder` to GitHub Pages on every push that changes it. One-time setup: repository **Settings → Pages → Source: GitHub Actions**. The page is then at `https://<user>.github.io/<repo>/`.

The page doesn't talk to the server, so it's safe to be public.

## Update the skin data

```bash
node loadout/tools/build-data.mjs
node loadout/tools/codec.test.mjs
```

By default it downloads the kgns config files and the ByMykel data. To use the exact files from your server instead:

```bash
node loadout/tools/build-data.mjs \
  --weapons-cfg /srv/csgo-server/csgo/addons/sourcemod/configs/weapons/weapons_english.cfg \
  --gloves-cfg /srv/csgo-server/csgo/addons/sourcemod/configs/gloves/gloves_english.cfg
```

## Code format

Documented at the top of `builder/codec.js`. The plugin's decoder (`plugin/loadout.sp`) must be changed together with it.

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
| `plugin/loadout.sp` | SourceMod plugin that applies a code (`/lo`, `!lo`, `sm_lo`) |
| `tools/build-data.mjs` | Regenerates `builder/data.json` |
| `tools/codec.test.mjs` | Tests for the code format |

## How it works

- The page encodes the loadout (weapon skins with float, seed and StatTrak, the knife you carry, T/CT gloves) into a compact code with a checksum, split into chat-sized parts.
- The plugin collects the parts, checks the code, writes the values into the databases of kgns **Weapons & Knives** and **Gloves** (same `storage-local` SQLite by default), then reloads those two plugins so they read the new values.
- Only the weapons in the code change; everything else, including name tags, stays as it was.

The skin list comes from the skin plugins' own config files, so the page only offers what `!ws` and `!gloves` offer. Images, float ranges and rarity colours come from [ByMykel/CSGO-API](https://github.com/ByMykel/CSGO-API) (MIT). The images are hosted by Steam and are current renders, so a few older weapon models look slightly different in CS:GO.

## Install the plugin

On the server, as the `csgo` user (needs SourceMod 1.12 and the two skin plugins):

```bash
cd /srv/csgo-server/csgo/addons/sourcemod/scripting
cp /path/to/repo/loadout/plugin/loadout.sp .
./spcomp loadout.sp -o ../plugins/loadout.smx
```

Then `sm plugins load loadout` in the server console, or restart the server.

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

# CS:GO Legacy Server + Dashboard

A private Counter-Strike: Global Offensive (legacy, 1.38.8.1) dedicated server in Docker, with a small Next.js admin dashboard.

- Players join from the **standalone CS:GO** on Steam (App ID **4465480**)
- Skins, knives and gloves (`!ws`, `!knife`, `!gloves`)
- Steam Workshop maps (`sm_mapws <id>`)
- Web dashboard: map change, Workshop maps (with a saved list), game mode, bots, player list with kick, console, restart, stop/start

```mermaid
flowchart LR
    players(["Players<br/>standalone CS:GO"])
    admin(["Admin<br/>browser on the LAN"])

    subgraph host["Host (network_mode: host)"]
        csgo["csgo<br/>srcds on port 27016"]
        dashboard["csgo-dashboard<br/>Next.js on port 3000"]
        files[("SERVER_PATH<br/>game files, plugins, cfg")]
    end

    players -- "UDP 27016" --> csgo
    admin -- "HTTP 3000" --> dashboard
    dashboard -- "RCON (TCP 27016)" --> csgo
    csgo -- "mounted at /server" --- files
```

The game files, plugins and configs live **outside** the repo in `SERVER_PATH`. The repo contains only the container setup and the dashboard. Secrets live only in `.env`, which is ignored by git.

---

## Contents

- [Requirements](#requirements)
- [1. Prepare the host](#1-prepare-the-host)
- [2. Install the server files](#2-install-the-server-files)
- [3. Install the plugins](#3-install-the-plugins)
- [4. Configure and start](#4-configure-and-start)
- [Everyday use](#everyday-use)
- [Settings (.env)](#settings-env)
- [Letting friends join](#letting-friends-join)
- [Updating](#updating)
- [Backups](#backups)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)

---

## Requirements

- Linux host with Docker and the Compose plugin (tested on Nobara/Fedora; Debian VM planned for Proxmox)
- About 40 GB of disk space for the server files
- A Steam account that is not "limited" (has spent at least $5) and has a phone number, for the server token
- A Steam Web API key, for Workshop maps

---

## 1. Prepare the host

Create a user that owns the server files. It needs no password and no sudo, and must **not** be in the `docker` group:

```bash
sudo useradd -m -s /bin/bash csgo
id csgo        # note uid and gid for .env
```

Create the server folder on a disk with enough space and give it to that user:

```bash
sudo mkdir -p /mnt/games/csgo-server
sudo chown csgo:csgo /mnt/games/csgo-server
```

Also a small folder for the dashboard's Stop/Start switch (`STATE_PATH`):

```bash
sudo install -d -o csgo -g csgo /srv/csgo-state
```

---

## 2. Install the server files

The dedicated server is still **app 740** (not 730, that is CS2). The container can download it on first start:

```bash
git clone git@github.com:Schmarsch/csgo-server.git
cd csgo-server
cp .env.example .env
chmod 600 .env
# edit .env: SERVER_PATH, STATE_PATH, CSGO_UID, CSGO_GID, and set UPDATE_ON_START=1
sudo docker compose up csgo     # first run downloads ~35 GB, then starts the server
```

Once it has started, stop it with `Ctrl+C` and set `UPDATE_ON_START=0` again (or leave it at `1` to check for updates on every start).

Instead, you can also download manually with SteamCMD as the `csgo` user:
`steamcmd.sh +force_install_dir /mnt/games/csgo-server +login anonymous +app_update 740 validate +quit`

---

## 3. Install the plugins

Plugins go into the server folder, not the repo. Run everything as the `csgo` user (`sudo -iu csgo`). Versions below are the ones tested.

### Metamod:Source and SourceMod 1.12

SourceMod **1.13 does not work** with CS:GO. Stay on 1.12.

```bash
cd /mnt/games/csgo-server/csgo
MM=$(curl -s https://mms.alliedmods.net/mmsdrop/1.12/mmsource-latest-linux)
curl -sL "https://mms.alliedmods.net/mmsdrop/1.12/$MM" | tar xz
SM=$(curl -s https://sm.alliedmods.net/smdrop/1.12/sourcemod-latest-linux)
curl -sL "https://sm.alliedmods.net/smdrop/1.12/$SM" | tar xz
```

Check in the server console: `meta version` and `sm version`.

### CSGO-Server-Fix (joining from 4465480, Workshop fix)

[milan02shift/CSGO-Server-Fix](https://github.com/milan02shift/CSGO-Server-Fix) lets players of the standalone CS:GO join (No Lobby Reservation) and lets Workshop maps download while the server runs as 4465480. It replaces the older `nolobbyreservation.smx`; don't run both.

```bash
mkdir -p ~/serverfix && cd ~/serverfix
curl -sLO https://github.com/milan02shift/CSGO-Server-Fix/releases/download/v1.5.1/CSGOServerFix-1.5.1.zip
unzip -q -o CSGOServerFix-1.5.1.zip -d release
cp -r release/addons release/cfg /mnt/games/csgo-server/csgo/
```

Check: `sm_serverfix_status`. "No Lobby Reservation" and "Workshop Fix" should be `APPLIED`.

### Skins: PTaH + kgns Weapons & Knives + Gloves

Skin plugins are blocked by SourceMod's defaults, so first allow them:

```bash
cd /mnt/games/csgo-server/csgo/addons/sourcemod/configs
sed -i -E 's/("FollowCSGOServerGuidelines"[[:space:]]+)"yes"/\1"no"/; s/("BlockBadPlugins"[[:space:]]+)"yes"/\1"no"/' core.cfg
```

Then install:

```bash
mkdir -p ~/skins && cd ~/skins
curl -sLO https://github.com/komashchenko/PTaH/releases/download/v1.1.4/linux.zip
curl -sLO https://github.com/kgns/weapons/releases/download/v1.7.8/weapons-v1.7.8.zip
curl -sLO https://github.com/kgns/gloves/releases/download/v1.0.5/gloves-v1.0.5.zip
unzip -q -o linux.zip -d ptah
unzip -q -o weapons-v1.7.8.zip -d weapons
unzip -q -o gloves-v1.0.5.zip -d gloves
for d in ptah weapons gloves; do
  cp -r "$d/addons" /mnt/games/csgo-server/csgo/
  [ -d "$d/cfg" ] && cp -r "$d/cfg" /mnt/games/csgo-server/csgo/
done
```

Check: `sm exts list` shows PTaH, `sm plugins list` shows "Weapons & Knives" and "Gloves".

> Skin changers break Valve's rules for community servers and could get the server token banned. Fine for a private server among friends; that's your call.

### Loadout codes (optional)

A web page where players pick skins, knife and gloves with pictures, and a plugin that applies the result from a chat command (`/lo …`). Setup and details: [loadout/README.md](loadout/README.md).

### Admin rights

Find your Steam ID with `status` in the server console while connected, then:

```bash
echo '"STEAM_1:1:12345678" "99:z" // name' >> /mnt/games/csgo-server/csgo/addons/sourcemod/configs/admins_simple.ini
```

Reload with `sm_reloadadmins`. In-game: `!admin`.

Optional, a smaller admin menu:

```bash
cd /mnt/games/csgo-server/csgo/addons/sourcemod/plugins
mv funcommands.smx funvotes.smx soundcommands.smx reservedslots.smx disabled/
```

### server.cfg

`/mnt/games/csgo-server/csgo/cfg/server.cfg`, for example:

```
hostname "My CS:GO Server"
sv_password "changeme"
sv_region 3
sv_lan 0
sv_cheats 0
sv_allow_votes 1
mp_autoteambalance 1
```

Don't put `rcon_password` or `bot_quota` in here: `rcon_password` comes from `.env` (the container removes the line if it finds it), and `bot_quota` would reset the dashboard's bot setting on every map change.

### Workshop API key

Get a key at <https://steamcommunity.com/dev/apikey> (any domain name, e.g. `localhost`) and store it where srcds reads it on start:

```bash
echo "YOUR_KEY" > /mnt/games/csgo-server/csgo/webapi_authkey.txt
chmod 600 /mnt/games/csgo-server/csgo/webapi_authkey.txt
```

---

## 4. Configure and start

Create a server token at <https://steamcommunity.com/dev/managegameservers> with **App ID `4465480`**. Tokens for 730 don't work for players of the standalone CS:GO.

Fill in `.env` (see [Settings](#settings-env)), then:

```bash
sudo docker compose up -d --build
sudo docker compose ps
```

- Game: `connect <server-ip>:27016; password <sv_password>`
- Dashboard: `http://<server-ip>:3000`

---

## Everyday use

| What | Command |
|---|---|
| Server log | `sudo docker compose logs -f csgo` |
| Server console | `sudo docker attach csgo`, leave with **`Ctrl+P` `Ctrl+Q`** (`Ctrl+C` stops the server!) |
| Dashboard log | `sudo docker compose logs -f dashboard` |
| Apply `.env` changes | `sudo docker compose up -d` |
| Stop / start | `sudo docker compose stop` / `sudo docker compose start` |
| Rebuild after code changes | `sudo docker compose up -d --build` |

**In-game (admins):** `!admin`, `!map de_inferno`, `!kick name`
**In-game (everyone):** `!ws`, `!knife`, `!gloves`, `!rtvws <workshop id>`, `/lo …` (loadout code from the builder page)
**Server console:** `sm_mapws <workshop id>`, `sm_serverfix_status`, `sm plugins list`

### Workshop maps

CS2 took over CS:GO's Workshop (App 730). On the [Workshop page](https://steamcommunity.com/app/730/workshop/), turn on **"Show Incompatible Items"** in the sidebar to see the old CS:GO maps; CS2 maps won't load. The ID is the number after `?id=` in the URL. Old official map versions are uploaded as "[Compatibility Version …]".

To reuse a map, save its ID and a name with **Edit list** in the dashboard; it then shows up in the Workshop dropdown. The list is a plain JSON file, `workshop-maps.json` in `STATE_PATH`:

```json
{
  "123456789": "My aim map"
}
```

### Saved configs

A config is a list of console commands. Write it with **Edit list** in the dashboard's Configs card, then press **Run** to send the commands from top to bottom. Nothing runs on its own. A map change can reset the settings, because CS:GO loads its own configs again; press **Run** again in that case. `changelevel`, `quit` and similar are only allowed as the last line.

They are stored in `configs.json` in `STATE_PATH`:

```json
{
  "1v1 Practice": ["mp_freezetime 1", "mp_roundtime 60", "mp_restartgame 1"]
}
```

### Command suggestions

The console and the config editor suggest commands while you type, matching any part of the name: `freeze` finds `mp_freezetime`. The list comes from this server, plugins included. To refresh it after adding plugins:

1. In the dashboard console: `cvarlist log cvarlist.txt`
2. Copy `csgo/cvarlist.txt` from the server folder to the root of this repo.
3. `node dashboard/scripts/build-commands.mjs`, then rebuild the dashboard.

---

## Settings (.env)

| Setting | Default | Meaning |
|---|---|---|
| `SERVER_PATH` | | Host folder with the server files |
| `STATE_PATH` | | Folder (owned by `csgo`) for the Stop/Start switch and the saved Workshop maps and configs, shared by both containers |
| `CSGO_UID` / `CSGO_GID` | | `id -u csgo` / `id -g csgo` on the host |
| `GSLT` | | Server token for App ID 4465480 |
| `PORT` | `27016` | Game port (UDP for players, TCP for RCON) |
| `CLIENT_PORT` | `27006` | srcds client port; kept off 27005 so a CS:GO client on the same machine doesn't clash |
| `GAME_TYPE` / `GAME_MODE` | `0` / `0` | 0/0 casual, 0/1 competitive, 0/2 wingman, 1/0 arms race, 1/1 demolition, 1/2 deathmatch |
| `MAP` | `de_dust2` | Start map |
| `WORKSHOP_MAP` | | Workshop ID to start on instead of `MAP` |
| `MAXPLAYERS` | `10` | Player slots |
| `TICKRATE` | `128` | Server tickrate |
| `UPDATE_ON_START` | `0` | `1` = run SteamCMD (update or first install) before each start |
| `EXTRA_ARGS` | | Extra srcds arguments, e.g. `+sv_pure 0` |
| `RCON_PASSWORD` | | Used by the dashboard. Long and random, no spaces, no `$` |
| `DASHBOARD_PASSWORD` | | Dashboard login. No `$` (Compose would treat it as a variable) |
| `DASHBOARD_PORT` | `8080` | Web port of the dashboard (this setup uses `3000`) |
| `RCON_HOST` | `127.0.0.1` | Where the dashboard reaches srcds; use the LAN IP if 127.0.0.1 doesn't work |
| `DEBUG_AUTH` | `0` | `1` = log successful logins/session checks too (failures are always logged) |

Generate a random RCON password: `openssl rand -hex 24`

---

## Letting friends join

On the router, forward **only UDP 27016** to the server. Leave TCP 27016 (RCON) and the dashboard port closed to the internet; RCON is admin access.

Friends then use `connect <your-public-ip>:27016; password <sv_password>`.

To use the dashboard from other devices at home, open its port in the host firewall for the LAN only.

---

## Updating

- **Server (app 740):** set `UPDATE_ON_START=1`, then `sudo docker compose restart csgo`. CS:GO no longer gets game updates, so this is rarely needed.
- **Dashboard / container setup:** `git pull && sudo docker compose up -d --build`
- **Plugins:** download the new release and copy it over as in step 3. Stay on SourceMod 1.12.

The container re-applies the libgcc and App ID fixes on every start, so a SteamCMD `validate` can't undo them.

---

## Backups

The repo doesn't contain the plugins, configs or secrets. Back those up separately (the archive contains the token and API key, keep it private):

```bash
sudo tar czf csgo-config-backup-$(date +%F).tar.gz \
  -C /mnt/games/csgo-server csgo/addons csgo/cfg csgo/webapi_authkey.txt \
  -C "$PWD" .env
sudo chmod 600 csgo-config-backup-*.tar.gz
```

The game files themselves can always be downloaded again.

---

## Troubleshooting

**`Failed to open libtier0.so (… libgcc_s.so.1: version 'GCC_7.0.0' not found)`**
The server ships an old `bin/libgcc_s.so.1` that clashes with newer 32-bit system libraries. The entrypoint renames it on every start. When running outside Docker: `mv bin/libgcc_s.so.1 bin/libgcc_s.so.1.bak`.

**`Failed to open steamclient.so`**
Outside Docker, srcds needs `~/.steam/sdk32/steamclient.so` → link it to `steamcmd/linux32/steamclient.so`. The image does this already.

**Players of the standalone CS:GO can't join / "STEAM validation rejected"**
Server must run as App ID 4465480 (the entrypoint writes it into `steam_appid.txt` and `csgo/steam.inf`), the token must be created for **4465480**, and CSGO-Server-Fix (or NoLobbyReservation) must be loaded.

**Stop and Start**

**Stop** in the dashboard creates the file `stopped` in `STATE_PATH` and quits the server. Docker restarts the container, which then waits without starting srcds, so no game port is open and the playit tunnel leads nowhere. **Start** deletes the file, and the server starts within a few seconds. The file survives reboots, so a stopped server stays stopped. Without the dashboard: `sudo -u csgo touch /srv/csgo-state/stopped` to stop (then `sudo docker compose restart csgo`), `sudo -u csgo rm /srv/csgo-state/stopped` to start.

**"Your server needs to be restarted in order to receive the latest update"**
Shows up without a token. Goes away once a valid `GSLT` is set.

**`connect 127.0.0.1:27016` keeps "Retrying"**
Connecting to the server through 127.0.0.1 didn't work on the test machine. Use the machine's LAN IP instead (`ip -4 -br addr`). Same for the dashboard: if it can't reach the server, set `RCON_HOST` to the LAN IP.

**CS:GO and the server on the same machine fight over ports**
That's why the server uses 27016/27006 instead of the defaults 27015/27005, which the game client takes.

**`udp/ip : 127.0.1.1:…` in `status`**
srcds picked up the hostname's loopback address. The entrypoint starts it with `-ip 0.0.0.0`.

**Dashboard says the RCON password was rejected**
Check that `server.cfg` has no `rcon_password` line (the container removes it on start) and that `RCON_PASSWORD` has no spaces or `$`. After a rejection the dashboard pauses for 60 s, because srcds bans IPs after repeated wrong passwords.

**Dashboard login fails**
Check `sudo docker compose logs dashboard | grep '\[auth\]'`. "typed X chars, expected Y chars" with different numbers usually means a `$` in `DASHBOARD_PASSWORD` that Compose interpolated. No `[auth]` lines at all means an old image is running: `sudo docker compose build --no-cache dashboard && sudo docker compose up -d dashboard`.

**Bots turn off after every map change**
`server.cfg` runs on every map load. Remove `bot_quota` from it.

**Skins don't show**
They apply on respawn; in warmup you only have the pistol. Check `sm exts list` (PTaH) and the two `core.cfg` settings above.

**`read: -p: no coprocess`**
zsh's `read` differs from bash: use `read -rs "VAR?Prompt: "` instead of `read -rsp "Prompt: " VAR`.

---

## Credits

- [Metamod:Source](https://www.sourcemm.net) and [SourceMod](https://www.sourcemod.net) by AlliedModders
- [CSGO-Server-Fix](https://github.com/milan02shift/CSGO-Server-Fix) by milan02shift (No Lobby Reservation idea: [vanz](https://github.com/vanz666/NoLobbyReservation))
- [PTaH](https://github.com/komashchenko/PTaH) by komashchenko
- [Weapons & Knives](https://github.com/kgns/weapons) and [Gloves](https://github.com/kgns/gloves) by kgns
- The App ID 4465480 approach on Linux follows LinuxGSM's work ([PR #4963](https://github.com/GameServerManagers/LinuxGSM/pull/4963))

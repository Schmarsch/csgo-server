#!/bin/bash
# CS:GO legacy server entrypoint
# Applies the fixes needed for 2026 CS:GO, then starts srcds.
set -euo pipefail

SERVER_DIR=/server
APPID_RUNTIME="${APPID_RUNTIME:-4465480}"

# --- Stopped from the dashboard? Wait for Start ------------------------------
# The dashboard's Stop button creates this file and quits srcds. Docker then
# restarts the container, and we wait here (no game port open) until Start
# removes the file. This also keeps the server off after a reboot.
STOP_FLAG="${STATE_DIR:-/state}/stopped"
if [ -e "$STOP_FLAG" ]; then
  echo "== Server is stopped (dashboard). Waiting for Start..."
  trap 'exit 0' TERM INT   # let "docker compose down" stop us right away
  while [ -e "$STOP_FLAG" ]; do
    sleep 2 & wait $!
  done
  trap - TERM INT
  echo "== Start requested"
fi

# --- Optional update / first install --------------------------------------
if [ "${UPDATE_ON_START:-0}" = "1" ]; then
  echo "== Updating CS:GO server (app 740) =="
  if ! /home/csgo/steamcmd/steamcmd.sh +force_install_dir "$SERVER_DIR" \
       +login anonymous +app_update 740 +quit; then
    echo "!! Update failed, starting with existing files"
  fi
fi

cd "$SERVER_DIR"
if [ ! -x srcds_run ]; then
  echo "!! srcds_run not found in $SERVER_DIR."
  echo "!! For a first install, set UPDATE_ON_START=1 in .env"
  exit 1
fi

# --- Fix 1: old bundled libgcc breaks on new 32-bit libstdc++ --------------
if [ -f bin/libgcc_s.so.1 ]; then
  mv -f bin/libgcc_s.so.1 bin/libgcc_s.so.1.bak
  echo "== Moved bundled libgcc_s.so.1 out of the way"
fi

# --- Fix 2: run as the standalone CS:GO app so its players can join ---------
printf '%s' "$APPID_RUNTIME" > steam_appid.txt
sed -i "s/^appID=.*/appID=${APPID_RUNTIME}\r/" csgo/steam.inf
echo "== steam.inf: $(grep -a '^appID=' csgo/steam.inf | tr -d '\r')"

# --- Launch arguments ---------------------------------------------------------
ARGS=(
  -game csgo -console -usercon -norestart
  -ip "${IP:-0.0.0.0}" -port "${PORT:-27016}" +clientport "${CLIENT_PORT:-27006}"
  -tickrate "${TICKRATE:-128}" -maxplayers_override "${MAXPLAYERS:-10}"
  +game_type "${GAME_TYPE:-0}" +game_mode "${GAME_MODE:-0}"
  +mapgroup "${MAPGROUP:-mg_active}"
)

if [ -n "${WORKSHOP_MAP:-}" ]; then
  ARGS+=(+host_workshop_map "$WORKSHOP_MAP")
else
  ARGS+=(+map "${MAP:-de_dust2}")
fi

if [ -n "${GSLT:-}" ]; then
  ARGS+=(+sv_setsteamaccount "$GSLT")
else
  echo "!! GSLT not set: server will be LAN only"
fi

# --- RCON for the dashboard ---------------------------------------------------
if [ -n "${RCON_PASSWORD:-}" ]; then
  # server.cfg runs after the command line and would overwrite the password
  if grep -qE '^[[:space:]]*rcon_password' csgo/cfg/server.cfg 2>/dev/null; then
    sed -i -E '/^[[:space:]]*rcon_password/d' csgo/cfg/server.cfg
    echo "== Removed rcon_password from server.cfg (now set from RCON_PASSWORD)"
  fi
  ARGS+=(+rcon_password "$RCON_PASSWORD")
else
  echo "!! RCON_PASSWORD not set: the dashboard cannot control the server"
fi

if [ -n "${EXTRA_ARGS:-}" ]; then
  read -ra EXTRA <<< "$EXTRA_ARGS"
  ARGS+=("${EXTRA[@]}")
fi

echo "== Starting srcds on port ${PORT:-27016}"
exec ./srcds_run "${ARGS[@]}"

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import CommandField from "@/components/CommandField";
import ConfigsDialog from "@/components/ConfigsDialog";
import WorkshopMapsDialog from "@/components/WorkshopMapsDialog";
import type { CommandResult, SavedConfig, ServerStatus, WorkshopMap } from "@/lib/server";

type Offline = { online: false; stopped?: boolean; error: string };
type Status = ServerStatus | Offline | null;
type Notice = { kind: "ok" | "error"; text: string } | null;

type Props = {
  maps: string[];
  modes: { key: string; label: string }[];
};

const POLL_MS = 10_000;
const LOG_LINES = 200;

async function request<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    cache: "no-store",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    window.location.href = "/login";
    throw new Error("Logged out");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

const post = (body: Record<string, unknown>) =>
  request<{ message?: string; results?: CommandResult[] }>("/api/action", "POST", body);

const WORKSHOP_MAPS_URL = "/api/workshop-maps";
type WorkshopMaps = { maps: WorkshopMap[] };
const CONFIGS_URL = "/api/configs";
type Configs = { configs: SavedConfig[] };

export default function Dashboard({ maps, modes }: Props) {
  const [status, setStatus] = useState<Status>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [map, setMap] = useState(maps[0]);
  const [workshopId, setWorkshopId] = useState("");
  const [savedMaps, setSavedMaps] = useState<WorkshopMap[]>([]);
  const [savedId, setSavedId] = useState("");
  const [editingMaps, setEditingMaps] = useState(false);
  const [configs, setConfigs] = useState<SavedConfig[]>([]);
  const [configName, setConfigName] = useState("");
  const [editingConfigs, setEditingConfigs] = useState(false);
  const [botCount, setBotCount] = useState(10);
  const [command, setCommand] = useState("");
  const [log, setLog] = useState<CommandResult[]>([]);
  const logEnd = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    const res = await fetch("/api/status", { cache: "no-store" });
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    setStatus(await res.json());
  }, []);

  // Poll only while the tab is visible: every poll runs `status` over RCON,
  // and srcds prints the output of every RCON command to its console/log.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer) return;
      refresh();
      timer = setInterval(refresh, POLL_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => (document.visibilityState === "visible" ? start() : stop());
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  useEffect(() => {
    request<WorkshopMaps>(WORKSHOP_MAPS_URL)
      .then((data) => setSavedMaps(data.maps))
      .catch((err) =>
        setNotice({ kind: "error", text: `Could not load the saved maps: ${err.message}` }),
      );
    request<Configs>(CONFIGS_URL)
      .then((data) => setConfigs(data.configs))
      .catch((err) =>
        setNotice({ kind: "error", text: `Could not load the saved configs: ${err.message}` }),
      );
  }, []);

  useEffect(() => {
    logEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [log]);

  async function run(body: Record<string, unknown>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setNotice(null);
    try {
      const data = await post(body);
      if (data.message) setNotice({ kind: "ok", text: data.message });
      setTimeout(refresh, 1500);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  function addToLog(results: CommandResult[]) {
    setLog((l) => [...l, ...results].slice(-LOG_LINES));
  }

  async function sendCommand(e: React.FormEvent) {
    e.preventDefault();
    const cmd = command.trim();
    if (!cmd) return;
    setCommand("");
    try {
      addToLog((await post({ action: "command", command: cmd })).results ?? []);
    } catch (err) {
      const output = `Error: ${err instanceof Error ? err.message : err}`;
      addToLog([{ command: cmd, output, failed: true }]);
    }
  }

  async function runConfig(name: string) {
    setBusy(true);
    setNotice(null);
    try {
      const results = (await post({ action: "config", name })).results ?? [];
      addToLog(results);
      const failed = results.filter((r) => r.failed).length;
      setNotice(
        failed > 0
          ? { kind: "error", text: `${name}: ${failed} command(s) failed. See the console.` }
          : { kind: "ok", text: `${name}: all ${results.length} command(s) sent.` },
      );
      setTimeout(refresh, 1500);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setNotice({ kind: "error", text: `Could not run ${name}: ${reason}` });
    } finally {
      setBusy(false);
    }
  }

  async function saveConfig(config: SavedConfig, previous?: string) {
    const data = await request<Configs>(CONFIGS_URL, "POST", { ...config, previous });
    setConfigs(data.configs);
    setConfigName(config.name);
  }

  async function removeConfig(name: string) {
    const url = `${CONFIGS_URL}?name=${encodeURIComponent(name)}`;
    setConfigs((await request<Configs>(url, "DELETE")).configs);
  }

  async function saveMap(id: string, name: string) {
    const data = await request<WorkshopMaps>(WORKSHOP_MAPS_URL, "POST", { id, name });
    setSavedMaps(data.maps);
    setSavedId(id);
  }

  async function removeMap(id: string) {
    const data = await request<WorkshopMaps>(`${WORKSHOP_MAPS_URL}?id=${id}`, "DELETE");
    setSavedMaps(data.maps);
  }

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const online = status?.online === true ? status : null;
  const stopped = status?.online === false && status.stopped === true;
  // Nothing picked yet, or the picked map was removed: use the first one.
  const savedMap = savedMaps.find((m) => m.id === savedId) ?? savedMaps[0];
  const config = configs.find((c) => c.name === configName) ?? configs[0];
  const humans = online?.players.filter((p) => !p.bot) ?? [];
  const bots = online?.players.filter((p) => p.bot) ?? [];

  return (
    <main className="page">
      <header className="topbar">
        <div>
          <h1>{online?.hostname || "CS:GO Server"}</h1>
          <div className="meta">
            <span className={`badge ${online ? "on" : "off"}`}>
              {status === null
                ? "Connecting…"
                : online
                  ? "Online"
                  : stopped
                    ? "Stopped"
                    : "Offline"}
            </span>
            {online && (
              <>
                <span>
                  Map <strong>{online.map}</strong>
                </span>
                <span>
                  Mode <strong>{modes.find((m) => m.key === online.mode)?.label ?? "Custom"}</strong>
                </span>
                <span>
                  Players{" "}
                  <strong>
                    {online.humans}
                    {online.bots > 0 && ` + ${online.bots} bots`} / {online.maxPlayers}
                  </strong>
                </span>
              </>
            )}
          </div>
        </div>
        <button className="ghost" onClick={logout}>
          Log out
        </button>
      </header>

      {status && !status.online && !stopped && <div className="notice error">{status.error}</div>}
      {notice && <div className={`notice ${notice.kind}`}>{notice.text}</div>}

      <div className="grid">
        <section className="card">
          <h2>Map</h2>
          <div className="row">
            <select value={map} onChange={(e) => setMap(e.target.value)} disabled={!online}>
              {maps.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <button
              className="primary"
              disabled={busy || !online}
              onClick={() => run({ action: "map", map })}
            >
              Change
            </button>
          </div>

          <h3>Workshop map</h3>
          <div className="row">
            <select
              aria-label="Saved Workshop map"
              value={savedMap?.id ?? ""}
              onChange={(e) => setSavedId(e.target.value)}
              disabled={!online || !savedMap}
            >
              {!savedMap && <option value="">No saved maps</option>}
              {savedMaps.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <button onClick={() => setEditingMaps(true)}>Edit list</button>
            <button
              className="primary"
              disabled={busy || !online || !savedMap}
              onClick={() => savedMap && run({ action: "workshop", id: savedMap.id })}
            >
              Load
            </button>
          </div>
          <form
            className="row spaced"
            onSubmit={(e) => {
              e.preventDefault();
              run({ action: "workshop", id: workshopId });
            }}
          >
            <input
              placeholder="Workshop ID, e.g. 123456789"
              inputMode="numeric"
              value={workshopId}
              onChange={(e) => setWorkshopId(e.target.value.replace(/\D/g, ""))}
              disabled={!online}
            />
            <button className="primary" disabled={busy || !online || workshopId.length < 6}>
              Load
            </button>
          </form>
          <p className="hint">
            The number after <code>?id=</code> in the Workshop URL. Use CS:GO-era maps (turn on
            “Show Incompatible Items” in the Workshop).
          </p>
        </section>

        <section className="card">
          <h2>Game mode</h2>
          <div className="buttons">
            {modes.map((m) => (
              <button
                key={m.key}
                className={online?.mode === m.key ? "primary" : ""}
                disabled={busy || !online}
                onClick={() => run({ action: "mode", mode: m.key })}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="hint">
            Switching reloads the current map. Custom is for maps with their own rules, e.g. hide and
            seek.
          </p>

          <h3>Bots</h3>
          <div className="row">
            <input
              type="number"
              min={1}
              max={20}
              value={botCount}
              onChange={(e) => setBotCount(Number(e.target.value))}
              disabled={!online}
              className="narrow"
            />
            <button
              className="primary"
              disabled={busy || !online}
              onClick={() => run({ action: "bots", enabled: true, count: botCount })}
            >
              Bots on
            </button>
            <button
              disabled={busy || !online}
              onClick={() => run({ action: "bots", enabled: false })}
            >
              Bots off
            </button>
          </div>
          <p className="hint">
            Bots fill the server up to this many players.
            {online && ` Currently: ${online.botQuota > 0 ? `on (${online.botQuota})` : "off"}.`}
          </p>
        </section>

        <section className="card wide">
          <h2>Players</h2>
          {humans.length === 0 && bots.length === 0 ? (
            <p className="muted">Nobody is connected.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Steam ID</th>
                  <th>Time</th>
                  <th>Ping</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {[...humans, ...bots].map((p) => (
                  <tr key={p.userid}>
                    <td>{p.name}</td>
                    <td className="mono">{p.steamid}</td>
                    <td>{p.connected}</td>
                    <td>{p.ping ?? ""}</td>
                    <td className="right">
                      <button
                        className="danger small"
                        disabled={busy}
                        onClick={() =>
                          run({ action: "kick", userid: p.userid }, `Kick ${p.name}?`)
                        }
                      >
                        Kick
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="card wide">
          <h2>Configs</h2>
          <div className="row">
            <select
              aria-label="Saved config"
              value={config?.name ?? ""}
              onChange={(e) => setConfigName(e.target.value)}
              disabled={!config}
            >
              {!config && <option value="">No saved configs</option>}
              {configs.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
            <button onClick={() => setEditingConfigs(true)}>Edit list</button>
            <button
              className="primary"
              disabled={busy || !online || !config}
              onClick={() => config && runConfig(config.name)}
            >
              Run
            </button>
          </div>
          <p className="hint">
            Runs only when you press Run. A map change can reset these settings; then run it again.
          </p>
        </section>

        <section className="card wide">
          <h2>Console</h2>
          <div className="console">
            {log.length === 0 && (
              <p className="muted">
                Run any server command, e.g. <code>status</code>, <code>sm plugins list</code> or{" "}
                <code>mp_restartgame 1</code>.
              </p>
            )}
            {log.map((l, i) => (
              <div key={i}>
                <div className={`cmd ${l.failed ? "failed" : ""}`}>&gt; {l.command}</div>
                <pre>{l.output || "(no output)"}</pre>
              </div>
            ))}
            <div ref={logEnd} />
          </div>
          <form className="row" onSubmit={sendCommand}>
            <CommandField
              label="Command"
              placeholder="Command, e.g. type freeze to find mp_freezetime"
              value={command}
              onChange={setCommand}
              disabled={!online}
            />
            <button className="primary" disabled={!online || !command.trim()}>
              Send
            </button>
          </form>
        </section>

        <section className="card wide danger-zone">
          <div>
            <h2>{stopped ? "Server is stopped" : "Server"}</h2>
            <p className="hint">
              {stopped
                ? "Nobody can connect. It stays off, also after a reboot, until you start it."
                : "Restart: everyone is disconnected, back in about 30 seconds. Stop: off until you press Start."}
            </p>
          </div>
          {stopped ? (
            <button
              className="primary"
              disabled={busy}
              onClick={() => run({ action: "start" })}
            >
              Start
            </button>
          ) : (
            <div className="buttons">
              <button
                className="danger"
                disabled={busy || !online}
                onClick={() =>
                  run({ action: "restart" }, "Restart the server? Everyone will be disconnected.")
                }
              >
                Restart
              </button>
              <button
                className="danger"
                disabled={busy || status === null}
                onClick={() =>
                  run(
                    { action: "stop" },
                    "Stop the server? Everyone will be disconnected and it stays off until you press Start.",
                  )
                }
              >
                Stop
              </button>
            </div>
          )}
        </section>
      </div>

      {editingMaps && (
        <WorkshopMapsDialog
          maps={savedMaps}
          initialId={workshopId}
          onSave={saveMap}
          onRemove={removeMap}
          onClose={() => setEditingMaps(false)}
        />
      )}
      {editingConfigs && (
        <ConfigsDialog
          configs={configs}
          onSave={saveConfig}
          onRemove={removeConfig}
          onClose={() => setEditingConfigs(false)}
        />
      )}
    </main>
  );
}

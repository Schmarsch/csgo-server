// What the dashboard knows about CS:GO: maps, modes, and how to read `status`.

export const GAME_MODES = {
  casual: { label: "Casual", type: 0, mode: 0 },
  competitive: { label: "Competitive", type: 0, mode: 1 },
  wingman: { label: "Wingman", type: 0, mode: 2 },
  armsrace: { label: "Arms Race", type: 1, mode: 0 },
  demolition: { label: "Demolition", type: 1, mode: 1 },
  deathmatch: { label: "Deathmatch", type: 1, mode: 2 },
} as const;

export type GameModeKey = keyof typeof GAME_MODES;

export const MAPS = [
  "de_dust2",
  "de_mirage",
  "de_inferno",
  "de_nuke",
  "de_overpass",
  "de_vertigo",
  "de_ancient",
  "de_anubis",
  "de_train",
  "de_cache",
  "de_cbble",
  "de_tuscan",
  "cs_office",
  "cs_agency",
  "cs_italy",
  "de_lake",
  "de_shortdust",
  "de_shortnuke",
];

export type WorkshopMap = { id: string; name: string };

export type Player = {
  userid: number;
  name: string;
  steamid: string;
  connected: string;
  ping: number | null;
  bot: boolean;
};

export type ServerStatus = {
  online: true;
  hostname: string;
  map: string;
  humans: number;
  bots: number;
  maxPlayers: number;
  players: Player[];
  mode: GameModeKey | "unknown";
  botQuota: number;
};

function field(text: string, name: string): string {
  const m = text.match(new RegExp(`^${name}\\s*:\\s*(.*)$`, "m"));
  return m ? m[1].trim() : "";
}

export function cvarValue(text: string, name: string): string | null {
  const m = text.match(new RegExp(`"${name}"\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
}

export function parseStatus(text: string) {
  const hostname = field(text, "hostname");
  const map = field(text, "map").split(/\s+/)[0] ?? "";
  const counts = field(text, "players");
  const humans = Number(counts.match(/(\d+)\s+humans/)?.[1] ?? 0);
  const bots = Number(counts.match(/(\d+)\s+bots/)?.[1] ?? 0);
  const maxPlayers = Number(counts.match(/\((\d+)\/\d+\s+max\)/)?.[1] ?? 0);

  const players: Player[] = [];
  for (const line of text.split("\n")) {
    // Human:  # 2 1 "Name" STEAM_1:1:123 05:12 30 0 active 196608 1.2.3.4:27005
    const human = line.match(
      /^#\s*(\d+)\s+\d+\s+"(.*)"\s+(STEAM_\S+)\s+(\S+)\s+(\d+)\s+\d+\s+\S+/,
    );
    if (human) {
      players.push({
        userid: Number(human[1]),
        name: human[2],
        steamid: human[3],
        connected: human[4],
        ping: Number(human[5]),
        bot: false,
      });
      continue;
    }
    // Bot:    #3 "Albert" BOT active 64
    const bot = line.match(/^#\s*(\d+)\s+"(.*)"\s+BOT\b/);
    if (bot) {
      players.push({
        userid: Number(bot[1]),
        name: bot[2],
        steamid: "BOT",
        connected: "",
        ping: null,
        bot: true,
      });
    }
  }

  return { hostname, map, humans, bots, maxPlayers, players };
}

export function modeFromCvars(type: number, mode: number): GameModeKey | "unknown" {
  for (const [key, m] of Object.entries(GAME_MODES)) {
    if (m.type === type && m.mode === mode) return key as GameModeKey;
  }
  return "unknown";
}

// Input checks: everything that ends up in an RCON command is validated.
export const isMapName = (s: string) => /^[A-Za-z0-9_\-/]{1,64}$/.test(s);
export const isWorkshopId = (s: string) => /^\d{6,12}$/.test(s);
// Only ever shown in the dashboard, never sent to the server.
export const isWorkshopMapName = (s: string) => /^[^\p{Cc}]{1,60}$/u.test(s);

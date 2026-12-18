import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/auth";
import { listConfigs } from "@/lib/configs";
import { clearStopped, isStopped, markStopped } from "@/lib/power";
import { rcon, rconFireAndForget, rconScript } from "@/lib/rcon";
import {
  configProblem,
  GAME_MODES,
  isCommand,
  isMapName,
  isUnknownCommand,
  isWorkshopId,
  parseStatus,
  type CommandResult,
  type GameModeKey,
} from "@/lib/server";

export const dynamic = "force-dynamic";

type Body = {
  action?: string;
  map?: string;
  id?: string;
  mode?: string;
  userid?: number;
  enabled?: boolean;
  count?: number;
  command?: string;
  name?: string;
};

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export async function POST(req: Request) {
  if (!(await isLoggedIn("/api/action"))) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as Body;

  try {
    switch (body.action) {
      case "map": {
        if (!body.map || !isMapName(body.map)) return bad("Invalid map name.");
        await rcon([`changelevel ${body.map}`]);
        return NextResponse.json({ message: `Changing map to ${body.map}…` });
      }

      case "workshop": {
        const id = String(body.id ?? "").trim();
        if (!isWorkshopId(id)) return bad("A Workshop ID is a number, e.g. 123456789.");
        const [out] = await rcon([`sm_mapws ${id}`]);
        return NextResponse.json({
          message: out.trim() || `Downloading Workshop map ${id}. The map changes when it is ready.`,
        });
      }

      case "mode": {
        const key = body.mode as GameModeKey;
        const mode = GAME_MODES[key];
        if (!mode) return bad("Unknown game mode.");
        const [status] = await rcon(["status"]);
        const current = parseStatus(status).map || "de_dust2";
        await rcon([
          `game_type ${mode.type}`,
          `game_mode ${mode.mode}`,
          `changelevel ${current}`,
        ]);
        return NextResponse.json({ message: `Switching to ${mode.label} on ${current}…` });
      }

      case "kick": {
        const userid = Number(body.userid);
        if (!Number.isInteger(userid) || userid < 1) return bad("Invalid player.");
        await rcon([`kickid ${userid} "Kicked by admin"`]);
        return NextResponse.json({ message: "Player kicked." });
      }

      case "bots": {
        if (body.enabled) {
          const count = Math.min(Math.max(Number(body.count) || 10, 1), 20);
          await rcon(["bot_quota_mode fill", `bot_quota ${count}`]);
          return NextResponse.json({ message: `Bots on: filling up to ${count} players.` });
        }
        await rcon(["bot_quota 0", "bot_kick"]);
        return NextResponse.json({ message: "Bots off." });
      }

      case "restart": {
        await rconFireAndForget("quit");
        return NextResponse.json({
          message: "Server is restarting. It is usually back within 30 seconds.",
        });
      }

      case "stop": {
        // Flag first: when srcds quits, the container restarts and then waits.
        await markStopped();
        await rconFireAndForget("quit").catch(() => {});
        return NextResponse.json({
          message: "Server stopped. It stays off (also after a reboot) until you press Start.",
        });
      }

      case "start": {
        if (!(await isStopped())) return bad("The server is not stopped.");
        await clearStopped();
        return NextResponse.json({
          message: "Server is starting. It is usually ready within 30 seconds.",
        });
      }

      case "command": {
        const command = String(body.command ?? "").trim();
        if (!isCommand(command)) return bad("Enter a single command.");
        const [output] = await rcon([command]);
        const results: CommandResult[] = [{ command, output, failed: isUnknownCommand(output) }];
        return NextResponse.json({ results });
      }

      case "config": {
        const config = (await listConfigs()).find((c) => c.name === body.name);
        if (!config) return bad("This config no longer exists. Reload the page.");
        // configs.json can be edited by hand, so check it again here.
        const problem = configProblem(config.commands);
        if (problem) return bad(`${config.name}: ${problem}`);
        return NextResponse.json({ results: await rconScript(config.commands) });
      }

      default:
        return bad("Unknown action.");
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 502 },
    );
  }
}

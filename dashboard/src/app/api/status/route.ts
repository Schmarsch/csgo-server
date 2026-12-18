import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/auth";
import { isStopped } from "@/lib/power";
import { rcon } from "@/lib/rcon";
import { cvarValue, modeFromCvars, parseStatus, type ServerStatus } from "@/lib/server";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!(await isLoggedIn("/api/status"))) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  // Don't try RCON while stopped: it would only fail and log errors.
  if (await isStopped()) {
    return NextResponse.json({ online: false, stopped: true, error: "" });
  }
  try {
    const [status, gameType, gameMode, botQuota] = await rcon([
      "status",
      "game_type",
      "game_mode",
      "bot_quota",
    ]);
    const parsed = parseStatus(status);
    const body: ServerStatus = {
      online: true,
      ...parsed,
      mode: modeFromCvars(
        Number(cvarValue(gameType, "game_type") ?? -1),
        Number(cvarValue(gameMode, "game_mode") ?? -1),
      ),
      botQuota: Number(cvarValue(botQuota, "bot_quota") ?? 0),
    };
    return NextResponse.json(body);
  } catch (err) {
    return NextResponse.json({
      online: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

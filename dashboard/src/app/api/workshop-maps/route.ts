import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/auth";
import { isWorkshopId, isWorkshopMapName, type WorkshopMap } from "@/lib/server";
import { listWorkshopMaps, removeWorkshopMap, saveWorkshopMap } from "@/lib/workshop-maps";

export const dynamic = "force-dynamic";

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

// Check the login, then answer with the (updated) list of saved maps.
async function respond(action: () => Promise<WorkshopMap[]> | NextResponse) {
  if (!(await isLoggedIn("/api/workshop-maps"))) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  try {
    const result = await action();
    return result instanceof NextResponse ? result : NextResponse.json({ maps: result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}

export async function GET() {
  return respond(listWorkshopMaps);
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { id?: unknown; name?: unknown } | null;
  const id = String(body?.id ?? "").trim();
  const name = String(body?.name ?? "").trim();
  return respond(() => {
    if (!isWorkshopId(id)) return bad("A Workshop ID is a number, e.g. 123456789.");
    if (!isWorkshopMapName(name)) return bad("Enter a name of up to 60 characters.");
    return saveWorkshopMap(id, name);
  });
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  return respond(() => (isWorkshopId(id) ? removeWorkshopMap(id) : bad("Invalid Workshop ID.")));
}

import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/auth";
import { listConfigs, NameTakenError, removeConfig, saveConfig } from "@/lib/configs";
import { configProblem, isConfigName, type SavedConfig } from "@/lib/server";

export const dynamic = "force-dynamic";

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

// Check the login, then answer with the (updated) list of saved configs.
async function respond(action: () => Promise<SavedConfig[]> | NextResponse) {
  if (!(await isLoggedIn("/api/configs"))) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  try {
    const result = await action();
    return result instanceof NextResponse ? result : NextResponse.json({ configs: result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: err instanceof NameTakenError ? 409 : 500 },
    );
  }
}

export async function GET() {
  return respond(listConfigs);
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as {
    name?: unknown;
    commands?: unknown;
    previous?: unknown;
  } | null;
  const name = String(body?.name ?? "").trim();
  const commands = Array.isArray(body?.commands)
    ? body.commands.map((c) => String(c).trim())
    : [];
  const previous = typeof body?.previous === "string" ? body.previous : undefined;
  return respond(() => {
    if (!isConfigName(name)) return bad("Enter a name of up to 60 characters.");
    const problem = configProblem(commands);
    if (problem) return bad(problem);
    return saveConfig({ name, commands }, previous);
  });
}

export async function DELETE(req: Request) {
  const name = new URL(req.url).searchParams.get("name") ?? "";
  return respond(() => (name ? removeConfig(name) : bad("Invalid config name.")));
}

import { NextResponse } from "next/server";
import { authLog, checkPassword, createSessionValue, SESSION_COOKIE } from "@/lib/auth";

// Slow down guessing: after 5 wrong passwords, refuse logins for a minute.
let failures = 0;
let lockedUntil = 0;

export async function POST(req: Request) {
  if (Date.now() < lockedUntil) {
    authLog("login refused: locked for a minute after 5 wrong passwords");
    return NextResponse.json(
      { error: "Too many attempts. Try again in a minute." },
      { status: 429 },
    );
  }

  const { password } = (await req.json().catch(() => ({}))) as { password?: string };
  if (typeof password !== "string" || !checkPassword(password)) {
    failures++;
    if (failures >= 5) {
      lockedUntil = Date.now() + 60_000;
      failures = 0;
    }
    await new Promise((r) => setTimeout(r, 1000));
    return NextResponse.json({ error: "Wrong password." }, { status: 401 });
  }

  failures = 0;
  const { value, maxAge } = createSessionValue();
  const secure = process.env.COOKIE_SECURE === "1";
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, value, {
    httpOnly: true,
    sameSite: "strict",
    secure,
    path: "/",
    maxAge,
  });
  const url = new URL(req.url);
  authLog(
    `login ok, session cookie set (host ${req.headers.get("host")}, ` +
      `protocol ${req.headers.get("x-forwarded-proto") ?? url.protocol}, secure=${secure})`,
  );
  return res;
}

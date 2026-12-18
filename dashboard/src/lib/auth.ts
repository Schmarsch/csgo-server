import crypto from "node:crypto";
import { cookies } from "next/headers";

export const SESSION_COOKIE = "csgo_session";
const SESSION_HOURS = 12;

// Logging: what happened and why, never passwords or cookie contents.
// Failed checks are always logged; set DEBUG_AUTH=1 to log successes too.
const DEBUG = process.env.DEBUG_AUTH === "1";
export function authLog(message: string) {
  console.log(`[auth] ${new Date().toISOString()} ${message}`);
}

// A fresh signing key each time the dashboard starts: restarting the
// dashboard logs everyone out, and there is no extra secret to configure.
// Kept on globalThis because Next.js may load this module more than once
// (API routes and pages are bundled separately); all copies must share it.
const globalKey = globalThis as typeof globalThis & { __csgoSigningKey?: Buffer };
if (!globalKey.__csgoSigningKey) {
  globalKey.__csgoSigningKey = crypto.randomBytes(32);
  authLog(`new signing key ${keyId(globalKey.__csgoSigningKey)} (pid ${process.pid})`);
}
const signingKey = globalKey.__csgoSigningKey;

// Short fingerprint of the key, so logs show whether two parts agree.
function keyId(key: Buffer): string {
  return crypto.createHash("sha256").update(key).digest("hex").slice(0, 8);
}

function sign(value: string): string {
  return crypto.createHmac("sha256", signingKey).update(value).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function checkPassword(input: string): boolean {
  const expected = process.env.DASHBOARD_PASSWORD || "";
  if (!expected) {
    authLog("login refused: DASHBOARD_PASSWORD is empty or not set in the container");
    return false;
  }
  const ok = safeEqual(input, expected);
  if (!ok) {
    // Lengths only: enough to spot a password mangled by .env quoting.
    authLog(
      `login refused: wrong password (typed ${input.length} chars, expected ${expected.length} chars)`,
    );
  } else if (DEBUG) {
    authLog("login ok");
  }
  return ok;
}

export function createSessionValue(): { value: string; maxAge: number } {
  const maxAge = SESSION_HOURS * 3600;
  const expires = Math.floor(Date.now() / 1000) + maxAge;
  const payload = String(expires);
  if (DEBUG) authLog(`session issued with key ${keyId(signingKey)}`);
  return { value: `${payload}.${sign(payload)}`, maxAge };
}

function checkSession(value: string | undefined): { ok: boolean; reason: string } {
  if (!value) return { ok: false, reason: "no session cookie sent by the browser" };
  const [payload, sig] = value.split(".");
  if (!payload || !sig) return { ok: false, reason: "malformed session cookie" };
  if (!safeEqual(sig, sign(payload))) {
    return {
      ok: false,
      reason: `signature does not match key ${keyId(signingKey)} (dashboard restarted, or issued by another instance)`,
    };
  }
  if (Number(payload) <= Date.now() / 1000) return { ok: false, reason: "session expired" };
  return { ok: true, reason: "" };
}

export async function isLoggedIn(where = "?"): Promise<boolean> {
  const store = await cookies();
  const { ok, reason } = checkSession(store.get(SESSION_COOKIE)?.value);
  if (!ok) authLog(`not logged in at ${where}: ${reason}`);
  else if (DEBUG) authLog(`session ok at ${where}`);
  return ok;
}

import net from "node:net";
import { isUnknownCommand, leavingCommand, type CommandResult } from "@/lib/server";

// Minimal Source RCON client (Valve's TCP remote console protocol).
// https://developer.valvesoftware.com/wiki/Source_RCON_Protocol

const SERVERDATA_AUTH = 3;
const SERVERDATA_EXECCOMMAND = 2;
const SERVERDATA_RESPONSE_VALUE = 0;
const SERVERDATA_AUTH_RESPONSE = 2;

const TIMEOUT_MS = 5000;

// After a failed login, stop trying for a while. CS:GO bans an IP after
// repeated wrong RCON passwords, and the dashboard polls every few seconds.
const AUTH_BACKOFF_MS = 60_000;
let authBlockedUntil = 0;

export class RconError extends Error {}

type Packet = { id: number; type: number; body: string };

function encode(id: number, type: number, body: string): Buffer {
  const bodyBuf = Buffer.from(body, "utf8");
  const size = 4 + 4 + bodyBuf.length + 2;
  const buf = Buffer.alloc(4 + size);
  buf.writeInt32LE(size, 0);
  buf.writeInt32LE(id, 4);
  buf.writeInt32LE(type, 8);
  bodyBuf.copy(buf, 12);
  // two trailing null bytes are already zero from Buffer.alloc
  return buf;
}

class RconConnection {
  private socket: net.Socket;
  private buffer = Buffer.alloc(0);
  private waiters: Array<{ resolve: (p: Packet) => void; reject: (e: Error) => void }> = [];
  private queue: Packet[] = [];
  private error: Error | null = null;
  private nextId = 10;

  private constructor(socket: net.Socket) {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => this.onData(chunk));
    socket.on("error", (err) => this.fail(err));
    socket.on("close", () => this.fail(new RconError("Connection closed")));
  }

  static connect(host: string, port: number): Promise<RconConnection> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host, port });
      socket.setTimeout(TIMEOUT_MS, () =>
        socket.destroy(new RconError("Timed out talking to the server")),
      );
      socket.once("connect", () => resolve(new RconConnection(socket)));
      socket.once("error", (err) =>
        reject(new RconError(`Cannot reach server at ${host}:${port} (${err.message})`)),
      );
    });
  }

  private onData(chunk: Buffer) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const size = this.buffer.readInt32LE(0);
      if (this.buffer.length < 4 + size) break;
      const id = this.buffer.readInt32LE(4);
      const type = this.buffer.readInt32LE(8);
      const body = this.buffer.toString("utf8", 12, 4 + size - 2);
      this.buffer = this.buffer.subarray(4 + size);
      this.push({ id, type, body });
    }
  }

  private push(p: Packet) {
    const waiter = this.waiters.shift();
    if (waiter) waiter.resolve(p);
    else this.queue.push(p);
  }

  private fail(err: Error) {
    if (!this.error) this.error = err;
    for (const w of this.waiters.splice(0)) w.reject(this.error);
  }

  private read(): Promise<Packet> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  async auth(password: string) {
    const id = this.nextId++;
    this.socket.write(encode(id, SERVERDATA_AUTH, password));
    // Server answers with an empty RESPONSE_VALUE, then AUTH_RESPONSE.
    for (;;) {
      const p = await this.read();
      if (p.type === SERVERDATA_AUTH_RESPONSE) {
        if (p.id === -1) {
          authBlockedUntil = Date.now() + AUTH_BACKOFF_MS;
          throw new RconError("RCON password rejected. Check RCON_PASSWORD in .env.");
        }
        return;
      }
    }
  }

  async exec(command: string): Promise<string> {
    const id = this.nextId++;
    const marker = this.nextId++;
    this.socket.write(encode(id, SERVERDATA_EXECCOMMAND, command));
    // An empty RESPONSE_VALUE packet sent right after the command is echoed
    // back only once the full (possibly multi-packet) answer has been sent.
    this.socket.write(encode(marker, SERVERDATA_RESPONSE_VALUE, ""));
    let out = "";
    for (;;) {
      const p = await this.read();
      if (p.id === marker) break;
      if (p.id === id) out += p.body;
    }
    // Any extra packet the server sends after the marker carries the old
    // marker id and is ignored by the next exec().
    return out;
  }

  close() {
    this.socket.destroy();
  }
}

function config() {
  const host = process.env.RCON_HOST || "127.0.0.1";
  const port = Number(process.env.RCON_PORT || 27016);
  const password = process.env.RCON_PASSWORD || "";
  if (!password) throw new RconError("RCON_PASSWORD is not set.");
  return { host, port, password };
}

async function withConnection<T>(use: (conn: RconConnection) => Promise<T>): Promise<T> {
  if (Date.now() < authBlockedUntil) {
    const secs = Math.ceil((authBlockedUntil - Date.now()) / 1000);
    throw new RconError(`RCON password was rejected. Retrying in ${secs}s.`);
  }
  const { host, port, password } = config();
  const conn = await RconConnection.connect(host, port);
  try {
    await conn.auth(password);
    return await use(conn);
  } finally {
    conn.close();
  }
}

/** Run one or more commands over a single RCON connection. */
export function rcon(commands: string[]): Promise<string[]> {
  return withConnection(async (conn) => {
    const results: string[] = [];
    for (const cmd of commands) results.push(await conn.exec(cmd));
    return results;
  });
}

/**
 * Run a saved config from top to bottom. If the connection breaks halfway,
 * the results so far are kept and the rest is not sent.
 */
export function rconScript(commands: string[]): Promise<CommandResult[]> {
  return withConnection(async (conn) => {
    const results: CommandResult[] = [];
    for (const [i, command] of commands.entries()) {
      try {
        const output = await conn.exec(command);
        results.push({ command, output, failed: isUnknownCommand(output) });
      } catch (err) {
        // A map change or quit may drop the connection. That is expected.
        if (leavingCommand(command)) {
          results.push({ command, output: "Sent. No answer, because the server is changing map or quitting." });
          break;
        }
        const reason = err instanceof Error ? err.message : String(err);
        const left = commands.length - i - 1;
        const rest = left > 0 ? ` Not sent: the ${left} command(s) after this one.` : "";
        results.push({ command, output: `Error: ${reason}.${rest}`, failed: true });
        break;
      }
    }
    return results;
  });
}

/** Fire a command that makes the server go away (e.g. quit). */
export async function rconFireAndForget(command: string): Promise<void> {
  const { host, port, password } = config();
  const conn = await RconConnection.connect(host, port);
  try {
    await conn.auth(password);
    await Promise.race([
      conn.exec(command).catch(() => ""),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
  } finally {
    conn.close();
  }
}

// Closes the connections that are older than the database itself. When something
// sent has waited a few seconds, ONE separate connection asks the database how
// long it has been running; a connection opened before that is closed, and the
// driver opens a new one. A database that has run all along closes nothing,
// however long a query takes. SERVER-ONLY.

import { connect, type Socket } from "node:net";

import type postgres from "postgres";

export const silenceTimes = {
  /** Something sent has waited this long: ask. */
  waitMs: 5_000,
  /** Ask again this often while it waits. */
  everyMs: 5_000,
  /** The answer comes within this, or the question counts for nothing. */
  answerMs: 4_000,
  tickMs: 1_000,
};

/** `openedAt`: the first byte received, so never before the database that sent it started. */
type Watched = { socket: Socket; encrypted: boolean; openedAt: number; sentAt: number; heardAt: number; written: number; read: number };

const now = () => performance.now();

/** What was sent last is still without an answer. */
const waits = (w: Watched) => w.sentAt > w.heardAt;

/** The two clocks may drift apart: a connection that is hardly older than the database is left alone. */
const marginMs = (runningMs: number) => 50 + runningMs / 1000;

/** The connections opened before the database now running started. */
export function olderThanDatabase<T extends { openedAt: number }>(all: Iterable<T>, runningMs: number, at: number): T[] {
  return [...all].filter((w) => at - w.openedAt > runningMs + marginMs(runningMs));
}

/** One for the process: the built site can hold this file, and a pool, more than once. */
type Watch = { all: Set<Watched>; asking: boolean; askedAt: number; timer?: ReturnType<typeof setInterval> };
const WATCH = Symbol.for("aitamara.db.sockets");
const watch = ((globalThis as { [WATCH]?: Watch })[WATCH] ??= { all: new Set(), asking: false, askedAt: -Infinity });

/** Opens a pool's sockets and watches them. `ask`: how long the database has been running, in ms. */
export function watchedSockets(ask: () => Promise<number>) {
  const { all } = watch;

  async function check(): Promise<void> {
    watch.asking = true;
    const since = now();
    try {
      const runningMs = await ask();
      // Measured from before the question: a connection never looks older than it is.
      for (const w of olderThanDatabase(all, runningMs, since)) w.socket.destroy();
      // Encrypted, the order of the last bytes isn't known: one answer is enough until more is sent.
      for (const w of all) if (w.encrypted && w.sentAt <= since) w.heardAt = Math.max(w.heardAt, w.sentAt);
    } catch {
      // No answer: nothing is known, nothing is closed; asked again.
    } finally {
      watch.asking = false;
      watch.askedAt = now();
    }
  }

  watch.timer ??= setInterval(() => {
    const at = now();
    for (const w of all) {
      if (w.socket.destroyed) all.delete(w);
      if (!w.encrypted) continue;
      const { bytesRead, bytesWritten } = w.socket;
      if (bytesRead !== w.read) w.heardAt = at;
      if (bytesWritten !== w.written) w.sentAt = at + 0.001;
      Object.assign(w, { read: bytesRead, written: bytesWritten });
    }
    if (watch.asking || at - watch.askedAt < silenceTimes.everyMs) return;
    for (const w of all) if (waits(w) && at - w.sentAt >= silenceTimes.waitMs) return void check();
  }, silenceTimes.tickMs);
  watch.timer.unref();

  /** The driver's `socket` option; one host, as in DATABASE_URL. */
  return ({ host, port, path, ssl }: { host: string[]; port: number[]; path?: string | false; ssl?: unknown }): Socket => {
    const socket = path ? connect(path) : connect(port[0], host[0]);
    const w: Watched = { socket, encrypted: Boolean(ssl), openedAt: Infinity, sentAt: 0, heardAt: 0, written: 0, read: 0 };
    all.add(w);
    socket.once("data", () => (w.openedAt = now()));
    if (!w.encrypted) {
      const write = socket.write.bind(socket) as (...a: unknown[]) => boolean;
      socket.write = ((...a: unknown[]) => {
        if (!waits(w)) w.sentAt = now();
        return write(...a);
      }) as Socket["write"];
      socket.on("data", () => (w.heardAt = now()));
    }
    // As the driver does: the name for an encrypted connection.
    return Object.assign(socket, { host: host[0], port: port[0] });
  };
}

/** How long the database has been running, asked on a connection of its own, closed after. */
export function askRunning(driver: typeof postgres, url: string): () => Promise<number> {
  return async () => {
    const one = driver(url, { max: 1, prepare: false, fetch_types: false, connect_timeout: Math.ceil(silenceTimes.answerMs / 1000), onnotice: () => undefined });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = one<{ ms: number }[]>`SELECT (extract(epoch FROM clock_timestamp() - pg_postmaster_start_time()) * 1000)::float8 AS ms`;
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("no answer in time")), silenceTimes.answerMs)));
      const [{ ms }] = await Promise.race([answer, late]);
      if (!Number.isFinite(ms)) throw new Error("no answer");
      return ms;
    } finally {
      clearTimeout(timer);
      void one.end({ timeout: 0 }).catch(() => undefined);
    }
  };
}

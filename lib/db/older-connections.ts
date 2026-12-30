// Closes the connections that are older than the database itself. When a
// request has waited a few seconds, ONE separate connection asks the database
// how long it has been running; a connection opened before that is closed, and
// the driver opens a new one. A database that has run all along closes nothing,
// however long a query takes. SERVER-ONLY.

import type { Socket } from "node:net";

import type postgres from "postgres";

export const watchTimes = {
  /** A request has waited this long: ask. A connection the site ended this long ago is closed. */
  waitMs: 5_000,
  /** Ask again this often while it waits. */
  everyMs: 5_000,
  /** The answer comes within this, or the question counts for nothing. */
  answerMs: 4_000,
  tickMs: 1_000,
};

/** What the driver says of a connection (scripts/patch-postgres.mjs): a request waits, the site ended it, or neither. Anything else counts as neither. */
type State = "waits" | "ended" | "";
/** `over`: the encrypted socket the driver put over this one, which it reads and writes. */
type DriverSocket = Socket & { over?: Socket };
/** Closes the one the driver uses; the one under it closes with it. */
const close = (socket: DriverSocket) => void (socket.over ?? socket).destroy();
/** `openedAt`: the first byte received, so never before the database that sent it started. `since`: in this state, with nothing received. */
type Watched = { socket: DriverSocket; state: () => State; openedAt: number; last: State; read: number; since: number };
/** `id`: the database's own start time, the same at every answer until it starts again. */
type Answer = { id: string; runningMs: number };
type Start = { id: string; at: number };

/** One for the process: the built site can hold this file, and a pool, more than once. */
type Watch = { all: Set<Watched>; asking: boolean; askedAt: number; start?: Start; timer?: ReturnType<typeof setInterval> };
const WATCH = Symbol.for("aitamara.db.sockets");
const watch = ((globalThis as { [WATCH]?: Watch })[WATCH] ??= { all: new Set(), asking: false, askedAt: -Infinity });

const now = () => performance.now();

/** When the database started, on this process's clock: the earliest computed for the same start, whatever the database's clock does since. */
export function startOf(answer: Answer, askedAt: number, known?: Start): Start {
  if (!(answer.runningMs >= 0)) throw new Error("no answer");
  const at = askedAt - answer.runningMs;
  return { id: answer.id, at: known?.id === answer.id ? Math.min(known.at, at) : at };
}

/** The connections opened before `start`. The two clocks may drift apart: one that is hardly older is left alone. */
export function olderThan<T extends { openedAt: number }>(all: Iterable<T>, start: number, at: number): T[] {
  return [...all].filter((w) => w.openedAt < start - 50 - (at - start) / 1000);
}

/** The driver's `watch` option. `ask`: how long the database has been running. */
export function connectionWatch(ask: () => Promise<Answer>) {
  const { all } = watch;

  async function check(): Promise<void> {
    watch.asking = true;
    const askedAt = now();
    try {
      // Measured from before the question: a connection never looks older than it is.
      watch.start = startOf(await ask(), askedAt, watch.start);
      for (const w of olderThan(all, watch.start.at, askedAt)) close(w.socket);
    } catch {
      // No answer: nothing is known, nothing is closed; asked again.
    } finally {
      watch.asking = false;
      watch.askedAt = now();
    }
  }

  watch.timer ??= setInterval(() => {
    const at = now();
    let waits = false;
    for (const w of all) {
      const said = w.state();
      const last = said === "waits" || said === "ended" ? said : "";
      const read = w.socket.bytesRead;
      if (last !== w.last || read !== w.read || last === "") Object.assign(w, { last, read, since: at });
      if (w.socket.destroyed) all.delete(w);
      else if (at - w.since < watchTimes.waitMs) continue;
      else if (last === "ended") close(w.socket);
      else waits = true;
    }
    if (waits && !watch.asking && at - watch.askedAt >= watchTimes.everyMs) void check();
  }, watchTimes.tickMs);
  watch.timer.unref();

  return (socket: DriverSocket, state: () => State): void => {
    const w: Watched = { socket, state, openedAt: Infinity, last: "", read: 0, since: now() };
    socket.once("data", () => (w.openedAt = now()));
    all.add(w);
  };
}

/** How long the database has been running, asked on a connection of its own, closed after. */
export function askRunning(driver: typeof postgres, url: string): () => Promise<Answer> {
  return async () => {
    const sockets: DriverSocket[] = [];
    const options = {
      max: 1,
      prepare: false,
      fetch_types: false,
      connect_timeout: Math.ceil(watchTimes.answerMs / 1000),
      onnotice: () => undefined,
      watch: (socket: DriverSocket) => void sockets.push(socket),
    };
    const one = driver(url, options);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const answer = one<Answer[]>`SELECT extract(epoch FROM pg_postmaster_start_time())::text AS id,
        (extract(epoch FROM clock_timestamp() - pg_postmaster_start_time()) * 1000)::float8 AS "runningMs"`;
      const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("no answer in time")), watchTimes.answerMs)));
      return (await Promise.race([answer, late]))[0];
    } finally {
      clearTimeout(timer);
      void one.end({ timeout: 0 }).catch(() => undefined);
      // Its goodbye has a moment to leave; then it is closed, answered or not.
      setTimeout(() => sockets.forEach(close), watchTimes.tickMs).unref();
    }
  };
}

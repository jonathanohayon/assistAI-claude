// The database half of the health check (GET /api/health/db).
//
// /api/health stays trivial on purpose: Railway uses it to switch traffic to
// a new deploy, so a database blip there would fail a release or loop a
// restart. An EXTERNAL uptime check needs the other answer: "the server is up
// but its database is not". This module gives it, read-only and data-free:
//   - one `select 1` against the app's own pool;
//   - a short timeout (PING_TIMEOUT_MS): a hung database answers "down", it
//     never hangs the caller;
//   - concurrent requests SHARE one in-flight ping, and a result is reused for
//     RESULT_TTL_MS, so an unauthenticated route can't pile queries onto the
//     pool (5 connections);
//   - NEVER MORE THAN ONE QUERY OUTSTANDING: a query that outlives its timeout
//     (a hung database) still holds a pool connection, so while it hasn't
//     SETTLED no new query starts and the answer stays "down". A hung database
//     therefore costs exactly one connection, however often it is probed;
//   - the answer carries no error text, no timing, no data: { ok: true } or
//     { ok: false }.
// SERVER-ONLY.

export const PING_TIMEOUT_MS = 2_000;
export const RESULT_TTL_MS = 5_000;

export type Ping = () => Promise<unknown>;

export type HealthDbDeps = {
  ping: Ping;
  now: () => number;
  timeoutMs?: number;
  ttlMs?: number;
};

type State = { inFlight: Promise<boolean> | null; last: { ok: boolean; at: number } | null; outstanding: boolean };

function withTimeout(p: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    p.then(
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      () => {
        clearTimeout(timer);
        resolve(false);
      },
    );
  });
}

/** A checker with its own shared state (one per process in the route; one per test). */
export function makeHealthDbCheck(deps: HealthDbDeps): () => Promise<boolean> {
  const state: State = { inFlight: null, last: null, outstanding: false };
  const timeoutMs = deps.timeoutMs ?? PING_TIMEOUT_MS;
  const ttlMs = deps.ttlMs ?? RESULT_TTL_MS;
  return async () => {
    const t = deps.now();
    if (state.last && t - state.last.at < ttlMs) return state.last.ok;
    if (state.inFlight) return state.inFlight;
    // The previous query timed out but never settled: it still holds its
    // connection. Answer "down" without starting another one.
    if (state.outstanding) return false;
    let started: Promise<unknown>;
    try {
      started = Promise.resolve(deps.ping());
    } catch {
      started = Promise.reject(new Error("ping threw"));
    }
    state.outstanding = true;
    started.then(
      () => {
        state.outstanding = false;
      },
      () => {
        state.outstanding = false;
      },
    );
    state.inFlight = withTimeout(started, timeoutMs).then((ok) => {
      state.last = { ok, at: deps.now() };
      state.inFlight = null;
      return ok;
    });
    return state.inFlight;
  };
}

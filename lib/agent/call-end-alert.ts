// The STATE-BASED admin alert of call records that never reached the web, per
// ACCOUNT. SERVER-ONLY.
//
// THE CONTRACT (worker → POST /api/events):
//   event     "call_end_not_delivered"   (lib/event-classes.ts: ADMIN-ONLY)
//   source    "agent"
//   when      the worker's POST /api/calls/end failed on every attempt (3):
//             the call record (and its unconfirmedWrites) is lost
//   account   resolved like every worker event (lib/logger.ts
//             resolveEventUserId: userId, else metadata.origin.userId, else the
//             dialled number → phone_numbers)
//   metadata  { lastFailure: "5xx" | "4xx" | "thrown",
//               attempts: number,
//               unconfirmedWrites: number }
//             lastFailure = the class of the LAST attempt's failure;
//             unconfirmedWrites = how many entries the lost record's
//             `unconfirmedWrites` list held (bookings / cancellations / moves /
//             orders the agent could not confirm: the owner recap's line that
//             will now never be sent, lib/owner-recap/unconfirmed-lines.ts).
//   No caller data, no speech, no bodies, no messages.
// What is STORED (sanitizeCallEndNotDelivered + callEndNotDeliveredMessage):
// EXACTLY { lastFailure, attempts, unconfirmedWrites }, every other key
// dropped, and a fixed message built from those values (the posted message is
// never stored). A lastFailure outside the list (or absent) is stored as
// "other"; a number that is not a finite number is stored as 0, else
// truncated and clamped to 0..1000.
//
// THE STATE (app_settings `call_end_state:<userId>` =
// { failingSince, lastAlertAt, count, unconfirmedWrites, lastAt }):
//   - TRANSITION: the first event with no state (or a state quiet for 3 days)
//     → ONE « call-end not delivered; N unconfirmed writes in it » alert
//     (N = that event's unconfirmedWrites). Severity "critical" (it ignores
//     quiet hours, lib/monitoring-rules.ts shouldDeliver) when N > 0, else
//     "warning". count = 1, unconfirmedWrites = N.
//   - ANNOUNCED: NO alert per event; count + 1, unconfirmedWrites + N,
//     lastAt = now. EXCEPT the ESCALATION: an event with N > 0 while the
//     state holds 0 writes so far (the announced alert was a "warning") →
//     ONE critical « … now N unconfirmed writes » (an owner line is at stake).
//   - the DAILY reminder (warning, quiet hours apply), 24 h after the last
//     alert / reminder / escalation, by the monitor sweep
//     (sweepCallEndStates, lib/monitoring.ts runMonitorTick): since-when, the
//     count, the total of unconfirmed writes.
//   - RECOVERY: the next SUCCESSFUL /api/calls/end of that account (the call
//     row stored, app/api/calls/end/route.ts → fireCallEndDelivered) at least
//     CALL_END_RECOVERY_SETTLE_MS (30 min) after the last lost record → ONE
//     « call-end delivered again » (info), the state cleared. A success
//     sooner (a flapping endpoint) leaves the incident open: no recovery /
//     re-transition pair per flap. A success without an announced state →
//     nothing.
//   - QUIET ACCOUNT: no event for CALL_END_QUIET_CLOSE_MS (3 days) after
//     lastAt → ONE closing line (info) by the sweep, the state cleared; a
//     later event is a new transition (also when the sweep missed the close).
//   - GLOBAL COLLAPSE, transitions only: once transitions alerted for
//     CALL_END_COLLAPSE_ACCOUNTS distinct accounts in one UTC hour, the next
//     account's transition sends ONE « call-end not delivered on several
//     accounts: <n> » (critical when that event carries writes, else warning)
//     and further transitions that hour are muted. A collapsed / muted
//     transition still announces its state (its escalation, reminders and
//     recovery work). The hour row: app_settings `call_end_hour:<YYYY-MM-DDTHH>`
//     = { alerted: [userId], collapsedAt }; writing a NEW hour row prunes the
//     rows older than 7 days (fail-open).
//
// Every send goes through the alert ledger (lib/alerts.ts); a send that
// doesn't go out (quiet hours, no channel, the ledger holding the slot) leaves
// the state as it was (the next event / success / sweep retries).
// The success path reads the state at most once an hour per account per
// process (OK_RECHECK_MS), unless this process saw a not-delivered event of
// that account since.
//
// OFF THE CALL PATH: /api/events fires onCallEndNotDelivered and forgets it,
// /api/calls/end fires onCallEndDelivered and forgets it (fireSafely): a
// throwing or hanging state read or alert never delays nor changes either
// route's answer.
// FAIL-OPEN: the state unreadable on an event → the transition alert on a
// 24 h ledger window; the hour row unreadable → the per-account transition
// (no collapse); the state unreadable on a success or a sweep → nothing. A
// state write failure is logged. Nothing here ever throws.
// The alerts name the account id, counts, the failure class and dates: never
// a message nor caller data.

import { and, eq, like, lt } from "drizzle-orm";

import { fireSafely } from "@/lib/agent/fire-safely";
import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";

export const CALL_END_NOT_DELIVERED_EVENT = "call_end_not_delivered";

export const CALL_END_FAILURES = ["5xx", "4xx", "thrown"] as const;
export type CallEndFailure = (typeof CALL_END_FAILURES)[number] | "other";

/** The stored metadata of a call_end_not_delivered event: nothing else is ever kept. */
export type CallEndNotDeliveredFields = {
  lastFailure: CallEndFailure;
  attempts: number;
  unconfirmedWrites: number;
};

const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** The highest stored count (attempts, unconfirmedWrites). */
export const CALL_END_MAX_COUNT = 1000;
/** The daily reminder: a day after the last alert, escalation or reminder. */
export const CALL_END_REMINDER_AFTER_MS = DAY_MS;
/** An incident with no event for this long is closed. */
export const CALL_END_QUIET_CLOSE_MS = 3 * DAY_MS;
/** Distinct accounts with a transition alert in one UTC hour before the collapse. */
export const CALL_END_COLLAPSE_ACCOUNTS = 3;
/** Collapse hour rows older than this are pruned. */
export const CALL_END_HOUR_KEEP_MS = 7 * DAY_MS;
/** A success recovers only when the last lost record is at least this old (no alert pair per flap). */
export const CALL_END_RECOVERY_SETTLE_MS = 30 * 60_000;
/** How long a success that found no announced incident skips the next state read. */
export const CALL_END_OK_RECHECK_MS = HOUR_MS;

function clampCount(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return 0;
  return Math.min(CALL_END_MAX_COUNT, Math.max(0, Math.trunc(v)));
}

/** The worker's metadata reduced to the contract: exactly lastFailure / attempts / unconfirmedWrites. */
export function sanitizeCallEndNotDelivered(metadata: Record<string, unknown> | undefined | null): CallEndNotDeliveredFields {
  const m = metadata && typeof metadata === "object" ? metadata : {};
  const f = m["lastFailure"];
  return {
    lastFailure: typeof f === "string" && (CALL_END_FAILURES as readonly string[]).includes(f) ? (f as CallEndFailure) : "other",
    attempts: clampCount(m["attempts"]),
    unconfirmedWrites: clampCount(m["unconfirmedWrites"]),
  };
}

/** The stored message: built from the sanitized values only, never the posted text. */
export function callEndNotDeliveredMessage(f: CallEndNotDeliveredFields): string {
  return `call-end not delivered: ${f.attempts} attempts, last ${f.lastFailure}, ${f.unconfirmedWrites} unconfirmed writes`;
}

function utcHour(t: number): string {
  return new Date(t).toISOString().slice(0, 13);
}

function utcDay(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

function iso(t: number): string {
  return new Date(t).toISOString();
}

const STATE_PREFIX = "call_end_state:";
const HOUR_PREFIX = "call_end_hour:";

/** The app_settings key holding one account's state. */
export function callEndStateKey(userId: string): string {
  return `${STATE_PREFIX}${userId}`;
}

/** The app_settings key of one UTC hour's transitions (the collapse counter). */
export function callEndHourKey(now: number): string {
  return `${HOUR_PREFIX}${utcHour(now)}`;
}

/** The ledger key of a transition alert: one per account (the critical one has its own, so a warning never holds it). */
export function callEndAlertKey(userId: string, severity: "critical" | "warning"): string {
  return severity === "critical" ? `call_end_not_delivered_writes:${userId}` : `call_end_not_delivered:${userId}`;
}

/** The ledger key of the global collapse alert: one per UTC hour. */
export function callEndCollapseKey(now: number): string {
  return `call_end_not_delivered_collapse:${utcHour(now)}`;
}

// ── The state ──────────────────────────────────────────────────────────────

export type CallEndState = {
  /** The transition (epoch ms). */
  failingSince: number;
  /** The transition alert, the escalation or the last reminder that went out (epoch ms). */
  lastAlertAt: number;
  /** Not-delivered events since the transition, the transition included. */
  count: number;
  /** Unconfirmed writes in those lost records, summed. */
  unconfirmedWrites: number;
  /** The last not-delivered event (epoch ms): the 3-day close counts from it. */
  lastAt: number;
};

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A stored value that isn't a valid state counts as no state. */
export function parseCallEndState(raw: string | null): CallEndState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { failingSince, lastAlertAt, count, unconfirmedWrites, lastAt } = v;
    if (!isNum(failingSince) || !isNum(lastAlertAt) || !isNum(count) || !isNum(unconfirmedWrites) || !isNum(lastAt)) return null;
    return { failingSince, lastAlertAt, count, unconfirmedWrites, lastAt };
  } catch {
    return null;
  }
}

type AlertArgs = Parameters<typeof alertAdmins>[0];

/** The transition alert: critical when the lost record held unconfirmed writes. */
export function callEndTransitionArgs(userId: string, f: CallEndNotDeliveredFields): AlertArgs {
  const critical = f.unconfirmedWrites > 0;
  return {
    key: callEndAlertKey(userId, critical ? "critical" : "warning"),
    subject: `Call-end not delivered; ${f.unconfirmedWrites} unconfirmed writes in it`,
    body: `Account ${userId}: the voice agent could not deliver a call record to the web (${f.attempts} attempts, the last ${f.lastFailure}); that record is lost, with ${f.unconfirmedWrites} unconfirmed writes in it${critical ? ": the owner will not get the « to check » line for them" : ""}. Further lost records are counted, not alerted one by one.`,
    dedupMs: HOUR_MS,
    severity: critical ? "critical" : "warning",
  };
}

export type CallEndInput = { type: "not_delivered"; fields: CallEndNotDeliveredFields } | { type: "delivered" } | { type: "tick" };

/**
 * The rules, pure: one account's state, an input (a not-delivered event, a
 * delivered call-end, or a sweep tick), a fixed instant → the alert (if any),
 * the next state (undefined = unchanged, null = clear), and whether it is a
 * transition (the caller then applies the collapse).
 */
export function decideCallEndState(
  state: CallEndState | null,
  input: CallEndInput,
  userId: string,
  now: number,
): { alert?: AlertArgs; next?: CallEndState | null; transition?: true } {
  const quiet = state !== null && now - state.lastAt >= CALL_END_QUIET_CLOSE_MS;
  if (input.type === "not_delivered") {
    const n = input.fields.unconfirmedWrites;
    if (state === null || quiet) {
      return {
        alert: callEndTransitionArgs(userId, input.fields),
        next: { failingSince: now, lastAlertAt: now, count: 1, unconfirmedWrites: n, lastAt: now },
        transition: true,
      };
    }
    const next = { ...state, count: state.count + 1, unconfirmedWrites: Math.min(state.unconfirmedWrites + n, Number.MAX_SAFE_INTEGER), lastAt: now };
    if (n > 0 && state.unconfirmedWrites === 0) {
      return {
        alert: {
          key: `call_end_not_delivered_escalated:${userId}:${state.failingSince}`,
          subject: `Call-end not delivered: now ${n} unconfirmed writes`,
          body: `Account ${userId}: call records have not reached the web since ${iso(state.failingSince)} (announced as a warning, no unconfirmed write so far); the latest lost record holds ${n} unconfirmed writes: the owner will not get the « to check » line for them. ${next.count} lost records in total.`,
          dedupMs: DAY_MS,
          severity: "critical",
        },
        next: { ...next, lastAlertAt: now },
      };
    }
    return { next };
  }
  if (state === null) return {};
  if (input.type === "delivered") {
    if (now - state.lastAt < CALL_END_RECOVERY_SETTLE_MS) return {};
    return {
      alert: {
        key: `call_end_delivered_again:${userId}:${utcHour(now)}`,
        subject: "Call-end delivered again",
        body: `Account ${userId}: a call record reached the web again at ${iso(now)}; ${state.count} lost since ${iso(state.failingSince)}, with ${state.unconfirmedWrites} unconfirmed writes in them.`,
        dedupMs: HOUR_MS,
        severity: "info",
      },
      next: null,
    };
  }
  if (quiet) {
    return {
      alert: {
        key: `call_end_not_delivered_closed:${userId}:${utcDay(now)}`,
        subject: "Call-end not delivered: alert closed",
        body: `Account ${userId}: no lost call record for 3 days: closing this alert; ${state.count} lost in total since ${iso(state.failingSince)} (the last at ${iso(state.lastAt)}), with ${state.unconfirmedWrites} unconfirmed writes in them.`,
        dedupMs: DAY_MS,
        severity: "info",
      },
      next: null,
    };
  }
  if (now - state.lastAlertAt < CALL_END_REMINDER_AFTER_MS) return {};
  return {
    alert: {
      key: `call_end_not_delivered_reminder:${userId}:${utcDay(now)}`,
      subject: `Call-end still not delivered since ${iso(state.failingSince)}`,
      body: `Daily reminder, not a new event: account ${userId} has lost ${state.count} call records since ${iso(state.failingSince)} (the last at ${iso(state.lastAt)}), with ${state.unconfirmedWrites} unconfirmed writes in them.`,
      dedupMs: DAY_MS,
      severity: "warning",
    },
    next: { ...state, lastAlertAt: now },
  };
}

// ── The collapse (transitions only) ────────────────────────────────────────

/** One UTC hour of transitions: the accounts that got one, and when the collapse went out. */
export type CallEndHourState = { alerted: string[]; collapsedAt: number | null };

/** A stored value that isn't a valid hour row counts as an empty hour. */
export function parseCallEndHourState(raw: string | null): CallEndHourState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object" || !Array.isArray(v.alerted)) return null;
    const c = v.collapsedAt;
    if (!(c === null || isNum(c))) return null;
    return { alerted: v.alerted.filter((x): x is string => typeof x === "string"), collapsedAt: c as number | null };
  } catch {
    return null;
  }
}

/**
 * The collapse, pure: the hour row, one TRANSITION, a fixed instant → the
 * alert (per account, or the collapse; none = muted), the next hour row (to
 * store once the alert went out).
 */
export function decideCallEndCollapse(
  hour: CallEndHourState | null,
  ev: { userId: string; fields: CallEndNotDeliveredFields },
  now: number,
): { alert?: AlertArgs; next?: CallEndHourState } {
  const h = hour ?? { alerted: [], collapsedAt: null };
  const { userId } = ev;
  if (h.collapsedAt !== null || h.alerted.includes(userId)) return {};
  const next = { alerted: [...h.alerted, userId], collapsedAt: null };
  if (h.alerted.length < CALL_END_COLLAPSE_ACCOUNTS) return { alert: callEndTransitionArgs(userId, ev.fields), next };
  const critical = ev.fields.unconfirmedWrites > 0;
  return {
    alert: {
      key: callEndCollapseKey(now),
      subject: `Call-end not delivered on several accounts: ${next.alerted.length}`,
      body: `In the UTC hour ${utcHour(now)}:00, call records stopped reaching the web on ${next.alerted.length} accounts (${next.alerted.join(", ")}). A shared cause is likely (the web's /api/calls/end). Further accounts this hour are not alerted one by one (their incidents are still tracked).`,
      dedupMs: HOUR_MS,
      severity: critical ? "critical" : "warning",
    },
    next: { ...next, collapsedAt: now },
  };
}

// ── Stores ─────────────────────────────────────────────────────────────────

async function readSetting(key: string): Promise<string | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return row?.value ?? null;
}

async function writeSetting(key: string, value: string): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
}

/** The per-account state store (+ the sweep's list), injectable for tests. */
export type CallEndStateStore = {
  read: (userId: string) => Promise<CallEndState | null>;
  write: (userId: string, state: CallEndState) => Promise<void>;
  clear: (userId: string) => Promise<void>;
  list: () => Promise<Array<{ userId: string; state: CallEndState }>>;
};

export const dbCallEndStateStore: CallEndStateStore = {
  async read(userId) {
    return parseCallEndState(await readSetting(callEndStateKey(userId)));
  },
  async write(userId, state) {
    await writeSetting(callEndStateKey(userId), JSON.stringify(state));
  },
  async clear(userId) {
    await db.delete(appSettings).where(eq(appSettings.key, callEndStateKey(userId)));
  },
  async list() {
    const rows = await db.select({ key: appSettings.key, value: appSettings.value }).from(appSettings).where(like(appSettings.key, `${STATE_PREFIX}%`));
    const out: Array<{ userId: string; state: CallEndState }> = [];
    for (const r of rows) {
      const userId = r.key.slice(STATE_PREFIX.length);
      const state = parseCallEndState(r.value);
      if (userId && state) out.push({ userId, state });
    }
    return out;
  },
};

/** The hour rows of the collapse, injectable for tests. */
export type CallEndHourStore = {
  read: (hourKey: string) => Promise<CallEndHourState | null>;
  write: (hourKey: string, state: CallEndHourState) => Promise<void>;
  /** Deletes the hour rows whose key sorts before `beforeKey`. */
  prune: (beforeKey: string) => Promise<void>;
};

export const dbCallEndHourStore: CallEndHourStore = {
  async read(hourKey) {
    return parseCallEndHourState(await readSetting(hourKey));
  },
  async write(hourKey, state) {
    await writeSetting(hourKey, JSON.stringify(state));
  },
  async prune(beforeKey) {
    await db.delete(appSettings).where(and(like(appSettings.key, `${HOUR_PREFIX}%`), lt(appSettings.key, beforeKey)));
  },
};

export type CallEndAlertDeps = {
  alert: (args: AlertArgs) => Promise<unknown>;
  state: CallEndStateStore;
  hour: CallEndHourStore;
  now: () => number;
};

/** The production deps; tests swap fields in place. */
export const callEndDeps: CallEndAlertDeps = {
  alert: (args) => alertAdmins(args),
  state: dbCallEndStateStore,
  hour: dbCallEndHourStore,
  now: () => Date.now(),
};

// ── IO ─────────────────────────────────────────────────────────────────────

/** The per-process memo of the success path: userId → when a success last found nothing announced. */
const okCheckedAt = new Map<string, number>();

/** Tests only: forget the success-path memo. */
export function resetCallEndOkMemo(): void {
  okCheckedAt.clear();
}

/** The class of a thrown value, never its message (it may carry data). */
function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
}

async function sendSafely(d: CallEndAlertDeps, args: AlertArgs): Promise<boolean> {
  try {
    return (await d.alert(args)) === true;
  } catch (e) {
    console.warn(`[call-end-alert] alert failed (${errorClass(e)})`);
    return false;
  }
}

async function safely(what: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (e) {
    console.warn(`[call-end-alert] ${what} failed (${errorClass(e)})`);
  }
}

/** One sanitized call_end_not_delivered event of `userId`. Never throws. */
export async function onCallEndNotDelivered(
  args: { userId: string; fields: CallEndNotDeliveredFields },
  d: CallEndAlertDeps = callEndDeps,
): Promise<void> {
  try {
    const { userId, fields } = args;
    okCheckedAt.delete(userId);
    const now = d.now();
    let state: CallEndState | null;
    try {
      state = await d.state.read(userId);
    } catch (e) {
      // Fail-open: the transition alert, at most once a day per account (and severity).
      console.warn(`[call-end-alert] state read failed (${errorClass(e)})`);
      await sendSafely(d, { ...callEndTransitionArgs(userId, fields), dedupMs: DAY_MS });
      return;
    }
    const decided = decideCallEndState(state, { type: "not_delivered", fields }, userId, now);
    const next = decided.next;
    if (!next) return;
    const announce = () => safely("state write", () => d.state.write(userId, next));
    if (!decided.transition) {
      // An escalation not sent: the state stays (the next event with writes retries it).
      if (decided.alert && !(await sendSafely(d, decided.alert))) return;
      await announce();
      return;
    }
    const hourKey = callEndHourKey(now);
    let hour: CallEndHourState | null;
    try {
      hour = await d.hour.read(hourKey);
    } catch (e) {
      // Fail-open: the per-account transition, no collapse.
      console.warn(`[call-end-alert] hour read failed (${errorClass(e)})`);
      if (await sendSafely(d, decided.alert!)) await announce();
      return;
    }
    const collapse = decideCallEndCollapse(hour, args, now);
    if (collapse.alert) {
      // Not sent: neither the hour row nor the state change, the next event retries.
      if (!(await sendSafely(d, collapse.alert))) return;
      const nextHour = collapse.next!;
      if (hour === null) {
        const cutoff = callEndHourKey(now - CALL_END_HOUR_KEEP_MS);
        await safely("hour prune", () => d.hour.prune(cutoff));
      }
      await safely("hour write", () => d.hour.write(hourKey, nextHour));
    }
    // Sent per account, sent as the collapse, or muted by it: the incident is tracked.
    await announce();
  } catch (e) {
    console.warn(`[call-end-alert] handler failed (${errorClass(e)})`);
  }
}

/** A SUCCESSFUL /api/calls/end of `userId`: the recovery of an announced incident. Never throws. */
export async function onCallEndDelivered(userId: string, d: CallEndAlertDeps = callEndDeps): Promise<void> {
  try {
    const now = d.now();
    const checked = okCheckedAt.get(userId);
    if (checked !== undefined && now - checked < CALL_END_OK_RECHECK_MS) return;
    let state: CallEndState | null;
    try {
      state = await d.state.read(userId);
    } catch (e) {
      console.warn(`[call-end-alert] state read failed (${errorClass(e)})`);
      okCheckedAt.set(userId, now);
      return;
    }
    const decided = decideCallEndState(state, { type: "delivered" }, userId, now);
    // Not sent (quiet hours, no channel, the ledger): the state stays, the next success retries.
    if (decided.alert && !(await sendSafely(d, decided.alert))) return;
    if (decided.next === null) await safely("state clear", () => d.state.clear(userId));
    // An incident still settling: no memo, the next success reads again.
    if (state === null || decided.next === null) okCheckedAt.set(userId, now);
  } catch (e) {
    console.warn(`[call-end-alert] delivered handler failed (${errorClass(e)})`);
  }
}

/**
 * The monitor sweep (lib/monitoring.ts runMonitorTick, every 5 min): each
 * announced incident gets its daily reminder or, after 3 quiet days, its
 * closing line. Never throws; returns the alerts sent.
 */
export async function sweepCallEndStates(d: CallEndAlertDeps = callEndDeps): Promise<number> {
  let sent = 0;
  try {
    const now = d.now();
    const rows = await d.state.list();
    for (const r of rows) {
      const decided = decideCallEndState(r.state, { type: "tick" }, r.userId, now);
      if (!decided.alert || !(await sendSafely(d, decided.alert))) continue;
      sent++;
      const next = decided.next;
      if (next === null) await safely("state clear", () => d.state.clear(r.userId));
      else if (next) await safely("state write", () => d.state.write(r.userId, next));
    }
  } catch (e) {
    console.warn(`[call-end-alert] sweep failed (${errorClass(e)})`);
  }
  return sent;
}

// The side effects in flight, so a test can wait for them (the routes never do).
const inFlight = new Set<Promise<unknown>>();

function track(p: Promise<boolean>): Promise<boolean> {
  inFlight.add(p);
  void p.finally(() => inFlight.delete(p));
  return p;
}

/** /api/events' entry: fires onCallEndNotDelivered and forgets it. Synchronous, never throws; the promise is for tests. */
export function fireCallEndNotDelivered(args: { userId: string; fields: CallEndNotDeliveredFields }): Promise<boolean> {
  return track(fireSafely(() => onCallEndNotDelivered(args, callEndDeps)));
}

/** /api/calls/end's entry, once the call row is stored: fires onCallEndDelivered and forgets it. Synchronous, never throws. */
export function fireCallEndDelivered(userId: string): Promise<boolean> {
  return track(fireSafely(() => onCallEndDelivered(userId, callEndDeps)));
}

/** Tests only: wait until every fired handler settled. */
export async function callEndAlertsSettled(): Promise<void> {
  while (inFlight.size) await Promise.all([...inFlight]);
}

/** Tests only: forget hung handlers (a later settle would wait for ever). */
export function forgetCallEndAlertsInFlight(): void {
  inFlight.clear();
}

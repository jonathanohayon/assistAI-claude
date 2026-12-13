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
//   - the DAILY reminder (warning), 24 h after the last alert / reminder /
//     escalation: a line of the daily combined message
//     (lib/agent/daily-reminders.ts, collectCallEndDue): since-when, the
//     count, the total of unconfirmed writes.
//   - RECOVERY: the next SUCCESSFUL /api/calls/end of that account (the call
//     row stored, app/api/calls/end/route.ts → fireCallEndDelivered) at least
//     CALL_END_RECOVERY_SETTLE_MS (30 min) after the last lost record → ONE
//     « call-end delivered again » (info), the state cleared. A success
//     sooner (a flapping endpoint) leaves the incident open: no recovery /
//     re-transition pair per flap. A success without an announced state →
//     nothing.
//   - QUIET ACCOUNT: no event for CALL_END_QUIET_CLOSE_MS (3 days) after
//     lastAt → ONE closing line (info) in the daily combined message, the
//     state cleared once it went out; a later event is a new transition (also
//     when the close was missed).
//   - THE COLLAPSE (lib/agent/alert-grouping.ts, the helper shared by every
//     kind), per ACCOUNT and UTC hour, each its own kind: transitions
//     ("call_end": beyond 3 accounts ONE « call-end not delivered on several
//     accounts: <n> », critical when that event carries writes, else
//     warning), escalations ("call_end_escalated": ONE critical « unconfirmed
//     writes now on N accounts ») and recoveries ("call_end_recovered": ONE
//     « N accounts recovered »). The rest of the hour is muted; a collapsed /
//     muted message still moves its state (escalation, reminders and
//     recovery keep working).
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
// 24 h ledger window; the hour row unreadable → the per-account message
// (no collapse); the state unreadable on a success → nothing; an unreadable
// row in the daily pass → skipped (logged). A state write failure is logged.
// Nothing here ever throws.
// The alerts name the account id, counts, the failure class and dates: never
// a message nor caller data.

import { eq, like } from "drizzle-orm";

import {
  type CollapseHourStore,
  type DueItem,
  collapseAlertKey,
  reminderTiming,
  collapseHourKey,
  dbCollapseHourStore,
  errorClass,
  runCollapsed,
  utcHour,
} from "@/lib/agent/alert-grouping";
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

function iso(t: number): string {
  return new Date(t).toISOString();
}

const STATE_PREFIX = "call_end_state:";

/** The app_settings key holding one account's state. */
export function callEndStateKey(userId: string): string {
  return `${STATE_PREFIX}${userId}`;
}

/** The app_settings key of one UTC hour's transitions (the collapse counter). */
export function callEndHourKey(now: number): string {
  return collapseHourKey("call_end", now);
}

/** The ledger key of a transition alert: one per account (the critical one has its own, so a warning never holds it). */
export function callEndAlertKey(userId: string, severity: "critical" | "warning"): string {
  return severity === "critical" ? `call_end_not_delivered_writes:${userId}` : `call_end_not_delivered:${userId}`;
}

/** The ledger key of the global collapse alert: one per UTC hour. */
export function callEndCollapseKey(now: number): string {
  return collapseAlertKey("call_end", now);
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
  /**
   * The recovery evidence (a delivered call-end) whose « delivered again » is
   * held (quiet hours, a failed send); absent = none. Never listed as failing;
   * the monitor tick releases the message (releaseHeldCallEndRecoveries),
   * then the state is cleared.
   */
  recoveredAt?: number;
};

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A stored value that isn't a valid state counts as no state. */
export function parseCallEndState(raw: string | null): CallEndState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { failingSince, lastAlertAt, count, unconfirmedWrites, lastAt, recoveredAt } = v;
    if (!(recoveredAt === undefined || recoveredAt === null || isNum(recoveredAt))) return null;
    if (!isNum(failingSince) || !isNum(lastAlertAt) || !isNum(count) || !isNum(unconfirmedWrites) || !isNum(lastAt)) return null;
    return { failingSince, lastAlertAt, count, unconfirmedWrites, lastAt, ...(isNum(recoveredAt) ? { recoveredAt } : {}) };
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
): { alert?: AlertArgs; due?: CallEndDue; next?: CallEndState | null; transition?: true; escalation?: true; held?: CallEndState } {
  const quiet = state !== null && now - state.lastAt >= CALL_END_QUIET_CLOSE_MS;
  if (input.type === "not_delivered") {
    const n = input.fields.unconfirmedWrites;
    // No incident, a quiet one, or one recovered whose message is still held → a NEW incident.
    if (state === null || quiet || state.recoveredAt !== undefined) {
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
        escalation: true,
      };
    }
    return { next };
  }
  if (state === null) return {};
  if (input.type === "delivered") {
    if (state.recoveredAt === undefined && now - state.lastAt < CALL_END_RECOVERY_SETTLE_MS) return {};
    const recoveredAt = state.recoveredAt ?? now;
    return {
      alert: {
        key: `call_end_delivered_again:${userId}:${utcHour(now)}`,
        subject: "Call-end delivered again",
        body: `Account ${userId}: a call record reached the web again at ${iso(recoveredAt)}; ${state.count} lost since ${iso(state.failingSince)}, with ${state.unconfirmedWrites} unconfirmed writes in them.`,
        dedupMs: HOUR_MS,
        severity: "info",
      },
      next: null,
      held: { ...state, recoveredAt },
    };
  }
  // Recovered, its message held: no reminder, no close (releaseHeldCallEndRecoveries sends it).
  if (state.recoveredAt !== undefined) return {};
  if (quiet) {
    return {
      due: {
        type: "close",
        text: `call-end: no lost call record for 3 days, closed; ${state.count} lost in total since ${iso(state.failingSince)} (the last at ${iso(state.lastAt)}), ${state.unconfirmedWrites} unconfirmed writes in them`,
        severity: "info",
      },
      next: null,
    };
  }
  const timing = reminderTiming(state.lastAlertAt, CALL_END_REMINDER_AFTER_MS, now);
  if (!timing) return {};
  return {
    due: {
      type: "reminder",
      text: `${state.count} call records lost since ${iso(state.failingSince)} (the last at ${iso(state.lastAt)}), ${state.unconfirmedWrites} unconfirmed writes in them`,
      severity: "warning",
      ...(timing === "early" ? { early: true as const } : {}),
    },
    next: { ...state, lastAlertAt: now },
  };
}

/** A daily line part decided by a tick: the reminder or the 3-day close. */
export type CallEndDue = { type: "reminder" | "close"; text: string; severity: "warning" | "info"; early?: true };

// ── The collapse messages (lib/agent/alert-grouping.ts) ──────────────────

function listBody(lines: string[]): string {
  return lines.map((l) => `- ${l}`).join("\n");
}

/** The transitions' collapse: critical when the event that triggers it carries writes. */
export function callEndCollapseArgs(lines: string[], accounts: number, critical: boolean, now: number): AlertArgs {
  return {
    key: callEndCollapseKey(now),
    subject: `Call-end not delivered on several accounts: ${accounts}`,
    body: `In the UTC hour ${utcHour(now)}:00, call records stopped reaching the web on ${accounts} accounts:\n${listBody(lines)}\nA shared cause is likely (the web's /api/calls/end). Further accounts this hour are not alerted one by one (their incidents are still tracked).`,
    dedupMs: HOUR_MS,
    severity: critical ? "critical" : "warning",
  };
}

/** The escalations' collapse (critical). */
export function callEndEscalationCollapseArgs(lines: string[], accounts: number, now: number): AlertArgs {
  return {
    key: collapseAlertKey("call_end_escalated", now),
    subject: `Call-end not delivered: unconfirmed writes now on ${accounts} accounts`,
    body: `In the UTC hour ${utcHour(now)}:00, lost call records started holding unconfirmed writes on ${accounts} accounts (announced as warnings so far):\n${listBody(lines)}\nThe owners will not get the « to check » lines for them. Further accounts this hour are not alerted one by one.`,
    dedupMs: HOUR_MS,
    severity: "critical",
  };
}

/** The recoveries' collapse: ONE « N accounts recovered » (info). */
export function callEndRecoveryCollapseArgs(lines: string[], accounts: number, now: number): AlertArgs {
  return {
    key: collapseAlertKey("call_end_recovered", now),
    subject: `${accounts} accounts recovered: call-end delivered again`,
    body: `In the UTC hour ${utcHour(now)}:00, call records reach the web again on ${accounts} accounts:\n${listBody(lines)}\nFurther accounts recovering this hour are not announced one by one.`,
    dedupMs: HOUR_MS,
    severity: "info",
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
  /** Every stored state; `state` null = a row that cannot be read (skipped, logged). */
  list: () => Promise<Array<{ userId: string; state: CallEndState | null }>>;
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
    const out: Array<{ userId: string; state: CallEndState | null }> = [];
    for (const r of rows) {
      const userId = r.key.slice(STATE_PREFIX.length);
      if (userId) out.push({ userId, state: parseCallEndState(r.value) });
    }
    return out;
  },
};

export type CallEndAlertDeps = {
  alert: (args: AlertArgs) => Promise<unknown>;
  state: CallEndStateStore;
  /** The collapse hour rows of every kind (lib/agent/alert-grouping.ts). */
  hour: CollapseHourStore;
  now: () => number;
};

/** The production deps; tests swap fields in place. */
export const callEndDeps: CallEndAlertDeps = {
  alert: (args) => alertAdmins(args),
  state: dbCallEndStateStore,
  hour: dbCollapseHourStore,
  now: () => Date.now(),
};

// ── IO ─────────────────────────────────────────────────────────────────────

/** The per-process memo of the success path: userId → when a success last found nothing announced. */
const okCheckedAt = new Map<string, number>();

/** Tests only: forget the success-path memo. */
export function resetCallEndOkMemo(): void {
  okCheckedAt.clear();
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
    if (decided.transition) {
      const critical = fields.unconfirmedWrites > 0;
      // Not sent: neither the hour row nor the state change, the next event retries.
      if (!(await collapsed(d, "call_end", userId, decided.alert!, (lines, n) => callEndCollapseArgs(lines, n, critical, now), now))) return;
    } else if (decided.escalation) {
      // An escalation not sent: the state stays (the next event with writes retries it).
      if (!(await collapsed(d, "call_end_escalated", userId, decided.alert!, (lines, n) => callEndEscalationCollapseArgs(lines, n, now), now))) return;
    }
    // Counted, or sent per account / as the collapse / muted: the incident is tracked.
    await safely("state write", () => d.state.write(userId, next));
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
    // Not sent (quiet hours, no channel, the ledger): the state stays, the next success retries
    // (after quiet hours, through the same collapse).
    if (decided.alert && !(await collapsed(d, "call_end_recovered", userId, decided.alert, (lines, n) => callEndRecoveryCollapseArgs(lines, n, now), now))) {
      // Held: the evidence recorded (no longer listed as failing); the monitor tick releases the message.
      const held = decided.held;
      if (held && state?.recoveredAt === undefined) await safely("held recovery write", () => d.state.write(userId, held));
      return;
    }
    if (decided.next === null) await safely("state clear", () => d.state.clear(userId));
    // An incident still settling: no memo, the next success reads again.
    if (state === null || decided.next === null) okCheckedAt.set(userId, now);
  } catch (e) {
    console.warn(`[call-end-alert] delivered handler failed (${errorClass(e)})`);
  }
}

/** One account's message through its kind's collapse; true = the state may move. */
function collapsed(
  d: CallEndAlertDeps,
  kind: "call_end" | "call_end_escalated" | "call_end_recovered",
  userId: string,
  single: AlertArgs,
  collapse: (lines: string[], accounts: number) => AlertArgs,
  now: number,
): Promise<boolean> {
  return runCollapsed({ kind, account: userId, single, collapse, hour: d.hour, send: (a) => sendSafely(d, a), now, tag: "call-end-alert" });
}

/**
 * Every incident whose daily reminder or 3-day close is due at `now`, as
 * line parts for the combined message (lib/agent/daily-reminders.ts). Each
 * item's commit applies its state change on the CURRENT row (re-read: an
 * event in between is kept; a new incident is left alone). An unreadable row
 * is skipped (logged). Throws only when the list throws.
 */
export async function collectCallEndDue(d: CallEndAlertDeps, now: number): Promise<DueItem[]> {
  const items: DueItem[] = [];
  let skipped = 0;
  for (const r of await d.state.list()) {
    if (!r.state) {
      skipped++;
      continue;
    }
    const decided = decideCallEndState(r.state, { type: "tick" }, r.userId, now);
    if (!decided.due) continue;
    const listed = r.state;
    const close = decided.due.type === "close";
    items.push({
      section: close ? "closed" : "call_end",
      account: r.userId,
      text: decided.due.text,
      severity: decided.due.severity,
      early: decided.due.early === true,
      commit: async () => {
        const cur = await d.state.read(r.userId);
        if (!cur || cur.failingSince !== listed.failingSince) return;
        if (close) {
          // A lost record since the listing: not quiet any more, kept open.
          if (cur.lastAt === listed.lastAt) await d.state.clear(r.userId);
          return;
        }
        await d.state.write(r.userId, { ...cur, lastAlertAt: now });
      },
    });
  }
  if (skipped) console.warn(`[call-end-alert] daily pass: ${skipped} unreadable state row(s) skipped`);
  return items;
}

/**
 * The monitor tick: every « delivered again » held (quiet hours, a failed
 * send) goes out through the SAME recovery collapse, and only then is its
 * state cleared (unless a new lost record replaced it meanwhile). Never
 * throws; returns the recoveries released (sent, collapsed or muted).
 */
export async function releaseHeldCallEndRecoveries(d: CallEndAlertDeps, now: number): Promise<number> {
  let released = 0;
  try {
    for (const r of await d.state.list()) {
      const st = r.state;
      if (!st || st.recoveredAt === undefined) continue;
      const at = st.recoveredAt;
      const alert = decideCallEndState(st, { type: "delivered" }, r.userId, now).alert!;
      if (!(await collapsed(d, "call_end_recovered", r.userId, alert, (lines, n) => callEndRecoveryCollapseArgs(lines, n, now), now))) continue;
      released++;
      await safely("held recovery clear", async () => {
        const cur = await d.state.read(r.userId);
        if (cur && cur.recoveredAt === at) await d.state.clear(r.userId);
      });
    }
  } catch (e) {
    console.warn(`[call-end-alert] release failed (${errorClass(e)})`);
  }
  return released;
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

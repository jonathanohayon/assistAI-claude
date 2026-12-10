// The STATE-BASED admin alerts of a voice-agent tool that keeps failing on an
// account, per ACCOUNT × FAMILY, with SEPARATE read and write states.
// SERVER-ONLY.
//
// THE CONTRACT (worker → POST /api/events, worker src/remote-log.ts):
//   event     "tool_outcome"             (lib/event-classes.ts: ADMIN-ONLY)
//   source    "agent"
//   level     "warn" for not_known, "info" for done
//   account   resolved like every worker event (lib/logger.ts
//             resolveEventUserId: userId, else metadata.origin.userId, else the
//             dialled number → phone_numbers)
//   metadata  { family: "calendar" | "orders" | "contacts",
//               access: "read" | "write",
//               outcome: "not_known" | "done",
//               kind?: "thrown" | "timeout" | "abort" | "5xx" | "401" | "4xx" | "malformed" | "repeat" }
//   The worker sends EVERY not_known and the FIRST done per family per call.
//   No caller data, no bodies, no messages.
// What is STORED (sanitizeToolOutcome + toolOutcomeMessage): EXACTLY
// { family, access, outcome[, kind] }, every other key dropped, and a fixed
// message built from those values (the posted message is never stored). A
// value outside the lists above is stored as "other" (never as a new name)
// and the state machines ignore the event when family, access or outcome is
// "other"; an unknown kind is stored as "other" and still counts.
// kind "repeat" (a blocked retry in the same call) counts for nothing in
// either state: its original not_known was already counted.
//
// READS (decideToolOutcomeAlert; app_settings `tool_outcome_state:<userId>:<family>`
// = { pendingReads, failingSince, lastAlertAt, access, kinds, failedAgainAt }):
//   - 3 not_known (access read) strictly within 30 minutes → ONE « failing »
//     warning (through the collapse, lib/agent/alert-grouping.ts); fewer, or
//     spread wider → nothing (pending reads kept).
//   - announced and still failing → nothing, except the daily reminder: the
//     first read not_known after the last alert is recorded (failedAgainAt,
//     one state write a day at most); 24 h after the last alert, a recorded
//     one makes the reminder DUE, and the daily combined message of the
//     monitor tick (lib/agent/daily-reminders.ts, collectToolOutcomeDue)
//     carries it, only then moving lastAlertAt (failedAgainAt cleared). No
//     read failure since the last alert → no reminder (as before: a reminder
//     needs a failure seen after the last alert).
//   - the first done (any access) after an announced read failure: the
//     family RECOVERS (see THE ACCOUNT INCIDENT below); a done without one →
//     nothing.
//
// WRITES (decideWriteState; app_settings `tool_outcome_write_state:<userId>:<family>`
// = { failingSince, lastAlertAt, count, lastNotKnownAt }), separate from the
// read state, so a read incident never mutes a write:
//   - TRANSITION: the first write not_known with no write state → the
//     « failing (write) » alert at once, severity "critical" (it ignores quiet
//     hours, lib/monitoring-rules.ts shouldDeliver); count = 1.
//   - announced: NO alert per write; count + 1, lastNotKnownAt = now.
//   - the DAILY reminder (warning), 24 h after the last alert / reminder: a
//     line « N unconfirmed since <ISO> » of the daily combined message
//     (lib/agent/daily-reminders.ts, collectToolOutcomeDue).
//   - QUIET ACCOUNT: no write not_known for WRITE_QUIET_CLOSE_MS (3 days)
//     after lastNotKnownAt → ONE closing line (« no unconfirmed write for 3
//     days … N in total since <ISO> ») in the same combined message, the
//     state cleared once it went out; a later not_known is a new transition
//     (also when the close was missed).
//   - a family recovers ONLY on the first done with access WRITE (see THE
//     ACCOUNT INCIDENT below).
//
// THE ACCOUNT INCIDENT (per access: read / write), in BOTH directions: an
// account's failing families of one access are ONE incident. Into failure:
// one transition alert for the account; a family failing while another is
// announced joins silently. Out of it: a family recovering while another
// still fails just LEAVES the incident (recoveredAt; no message; it drops out
// of the reminder line); when the LAST one recovers, ONE « OK again » for the
// incident, listing its families, since when (its start) and, for writes,
// the unconfirmed writes it held (reads track no failure count); then every
// family state cleared. Held by quiet hours (or a failed send): the evidence
// stays recorded, the account is never listed as failing, and the monitor
// tick releases the « OK again » (releaseHeldToolOutcomeRecoveries). A
// failure starting a NEW incident drops the held one.
//
// THE COLLAPSE (lib/agent/alert-grouping.ts, one helper for every kind),
// across accounts, counted per ACCOUNT, per UTC hour: read transitions,
// write transitions, read recoveries, write recoveries, each its own kind.
// Beyond 3 accounts → ONE « on N accounts » message, the rest muted (their
// states still move). A second family of an account already alerted this hour
// is folded into that account's message (no second message).
//
// Every send goes through the alert ledger (lib/alerts.ts); a send that
// doesn't go out leaves the state as it was (the next event / tick retries).
// A done reads each state at most once an hour per account × family per
// process (OK_RECHECK_MS) unless this process saw a failure of that state.
//
// OFF THE CALL PATH: /api/events fires onToolOutcome and forgets it
// (fireToolOutcomeAlert → lib/agent/fire-safely.ts): a throwing or hanging
// state read or alert never delays nor changes the intake's answer.
// FAIL-OPEN: the write state unreadable on a write not_known → the
// transition alert on a 24 h ledger window; the hour row unreadable → the
// per-account message (no collapse); a read state unreadable on a read,
// or any state on a done → nothing; an unreadable row in the daily pass →
// that row skipped (logged). A state write failure is logged. Nothing here
// ever throws.
// The alerts name the family, read / write, the kind classes, counts, dates
// and the account id: never a message nor caller data.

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

export const TOOL_OUTCOME_EVENT = "tool_outcome";

export const TOOL_FAMILIES = ["calendar", "orders", "contacts"] as const;
export const TOOL_ACCESSES = ["read", "write"] as const;
export const TOOL_OUTCOMES = ["not_known", "done"] as const;
export const TOOL_KINDS = ["thrown", "timeout", "abort", "5xx", "401", "4xx", "malformed", "repeat"] as const;

export type ToolFamily = (typeof TOOL_FAMILIES)[number];
export type ToolAccess = (typeof TOOL_ACCESSES)[number];
export type ToolOutcomeValue = (typeof TOOL_OUTCOMES)[number];
/** A kind class; "other" = a value outside the contract (still a failure). */
export type ToolKind = (typeof TOOL_KINDS)[number] | "other";

/** The stored metadata of a tool_outcome event: nothing else is ever kept. */
export type ToolOutcomeFields = {
  family: ToolFamily | "other";
  access: ToolAccess | "other";
  outcome: ToolOutcomeValue | "other";
  kind?: ToolKind;
};

const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** The read threshold: READ_THRESHOLD not_known reads strictly within READ_WINDOW_MS. */
export const READ_THRESHOLD = 3;
export const READ_WINDOW_MS = 30 * 60_000;
/** The daily reminder: a day after the last alert or reminder. */
export const REMINDER_AFTER_MS = DAY_MS;
/** A write incident with no write not_known for this long is closed. */
export const WRITE_QUIET_CLOSE_MS = 3 * DAY_MS;
/** How long a done that found no announced failure skips the next state read. */
export const OK_RECHECK_MS = HOUR_MS;

function pick<T extends string>(list: readonly T[], v: unknown): T | "other" {
  return typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : "other";
}

/** The worker's metadata reduced to the contract: exactly family / access / outcome[ / kind]. */
export function sanitizeToolOutcome(metadata: Record<string, unknown> | undefined | null): ToolOutcomeFields {
  const m = metadata && typeof metadata === "object" ? metadata : {};
  const out: ToolOutcomeFields = {
    family: pick(TOOL_FAMILIES, m["family"]),
    access: pick(TOOL_ACCESSES, m["access"]),
    outcome: pick(TOOL_OUTCOMES, m["outcome"]),
  };
  const kind = m["kind"];
  if (kind !== undefined && kind !== null) out.kind = pick(TOOL_KINDS, kind);
  return out;
}

/** The stored message: built from the sanitized values only, never the posted text. */
export function toolOutcomeMessage(f: ToolOutcomeFields): string {
  return `tool outcome: ${f.family} ${f.access} ${f.outcome}${f.kind ? ` (${f.kind})` : ""}`;
}

function utcText(t: number): string {
  return `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function iso(t: number): string {
  return new Date(t).toISOString();
}

/** The alert ledger key of the read « failing » alert: one per account × family. */
export function toolOutcomeFailedAlertKey(userId: string, family: ToolFamily): string {
  return `tool_outcome_failed:${userId}:${family}`;
}

/** The ledger key of a write transition alert: one per account × family. */
export function toolOutcomeWriteAlertKey(userId: string, family: ToolFamily): string {
  return `tool_outcome_write_failed:${userId}:${family}`;
}

/** The ledger key of the global write collapse alert: one per UTC hour. */
export function toolOutcomeWriteCollapseKey(now: number): string {
  return collapseAlertKey("tool_outcome_write", now);
}

/** The app_settings key of one UTC hour's write transitions (the collapse counter). */
export function toolOutcomeWriteHourKey(now: number): string {
  return collapseHourKey("tool_outcome_write", now);
}

const READ_STATE_PREFIX = "tool_outcome_state:";

/** The app_settings key holding one account × family READ state. */
export function toolOutcomeStateKey(userId: string, family: ToolFamily): string {
  return `${READ_STATE_PREFIX}${userId}:${family}`;
}

const WRITE_STATE_PREFIX = "tool_outcome_write_state:";

/** The app_settings key holding one account × family WRITE state. */
export function toolOutcomeWriteStateKey(userId: string, family: ToolFamily): string {
  return `${WRITE_STATE_PREFIX}${userId}:${family}`;
}

// ── The read state ─────────────────────────────────────────────────────────

export type PendingRead = { at: number; kind: ToolKind | null };

export type ToolOutcomeState = {
  /** Unannounced read failures, the newest READ_THRESHOLD - 1 within the window. */
  pendingReads: PendingRead[];
  /** When the announced failure started (epoch ms); null = nothing announced. */
  failingSince: number | null;
  /** The last « failing » alert or reminder that went out (epoch ms). */
  lastAlertAt: number | null;
  /** What was announced ("read"; "write" only in rows stored by an earlier build). */
  access: ToolAccess | null;
  /** The kind classes named so far (bounded by the kind list). */
  kinds: ToolKind[];
  /** The first read not_known after lastAlertAt (the reminder's evidence); null = none yet. */
  failedAgainAt: number | null;
  /**
   * The recovery evidence (the first done) whose « OK again » could not go out
   * yet (quiet hours, a failed send); null = none. Such a state is no longer
   * failing: never listed as failing; its « OK again » is released by the
   * monitor tick (releaseHeldToolOutcomeRecoveries), then the state cleared.
   */
  recoveredAt: number | null;
  /**
   * The start of the incident this family had LEFT (it recovered while the
   * account's incident stayed open) and is failing again in: kept while its
   * reads count up to the threshold, so a rejoin keeps the incident's
   * ORIGINAL start; dropped when it starts a new incident. Absent = none.
   */
  carriedSince?: number;
};

const KIND_SET = new Set<string>([...TOOL_KINDS, "other"]);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A stored value that isn't a valid state counts as no state. */
export function parseToolOutcomeState(raw: string | null): ToolOutcomeState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { pendingReads, failingSince, lastAlertAt, access, kinds, failedAgainAt, recoveredAt, carriedSince } = v;
    if (!Array.isArray(pendingReads) || !Array.isArray(kinds)) return null;
    // Absent in the rows stored by an earlier build: not due.
    if (!(failedAgainAt === undefined || failedAgainAt === null || isNum(failedAgainAt))) return null;
    if (!(recoveredAt === undefined || recoveredAt === null || isNum(recoveredAt))) return null;
    if (!(failingSince === null || isNum(failingSince)) || !(lastAlertAt === null || isNum(lastAlertAt))) return null;
    if ((failingSince === null) !== (lastAlertAt === null)) return null;
    if (!(access === null || access === "read" || access === "write")) return null;
    const reads: PendingRead[] = [];
    for (const p of pendingReads) {
      if (!p || typeof p !== "object" || !isNum((p as PendingRead).at)) return null;
      const k = (p as PendingRead).kind;
      reads.push({ at: (p as PendingRead).at, kind: typeof k === "string" && KIND_SET.has(k) ? (k as ToolKind) : null });
    }
    return {
      pendingReads: reads,
      failingSince: failingSince as number | null,
      lastAlertAt: lastAlertAt as number | null,
      access: access as ToolAccess | null,
      kinds: kinds.filter((k): k is ToolKind => typeof k === "string" && KIND_SET.has(k)),
      failedAgainAt: isNum(failedAgainAt) ? failedAgainAt : null,
      recoveredAt: isNum(recoveredAt) ? recoveredAt : null,
      ...(isNum(carriedSince) ? { carriedSince } : {}),
    };
  } catch {
    return null;
  }
}

type AlertArgs = Parameters<typeof alertAdmins>[0];

export type ToolOutcomeDecision = {
  /** The alert to send first; when it doesn't go out, `next` is NOT applied. */
  alert?: AlertArgs;
  /** undefined = unchanged; null = clear the row; else write it. */
  next?: ToolOutcomeState | null;
  /** Which collapse the alert goes through (lib/agent/alert-grouping.ts). */
  collapse?: "transition" | "recovery";
  /** A recovery: the state to keep when its « OK again » does not go out (the evidence recorded). */
  held?: ToolOutcomeState;
};

function kindsText(kinds: ToolKind[]): string {
  return kinds.length ? kinds.join(", ") : "no kind given";
}

function addKind(kinds: ToolKind[], k: ToolKind | null | undefined): ToolKind[] {
  return k && !kinds.includes(k) ? [...kinds, k] : kinds;
}

/**
 * The READ rules, pure: the read state of one account × family, one
 * sanitized event, a fixed instant → the alert to send (if any) and the next
 * state. A write not_known is not its business (decideWriteState).
 */
export function decideToolOutcomeAlert(
  state: ToolOutcomeState | null,
  ev: { userId: string; fields: ToolOutcomeFields },
  now: number,
): ToolOutcomeDecision {
  const { userId } = ev;
  const { family, access, outcome, kind } = ev.fields;
  if (family === "other" || access === "other" || outcome === "other") return {};
  const announced = state !== null && state.failingSince !== null && state.lastAlertAt !== null;

  if (outcome === "done") {
    if (!announced) return {};
    const recoveredAt = state.recoveredAt ?? now;
    return {
      // The pure per-family view; the IO sends ONE « OK again » per account incident (recoverFamily).
      alert: readIncidentRecoveredArgs(userId, [{ family, state: { ...state, recoveredAt } }], now),
      next: null,
      collapse: "recovery",
      held: { ...state, recoveredAt },
    };
  }

  if (kind === "repeat" || access === "write") return {};
  // A failure after a recovery whose « OK again » is still held: a NEW incident (the held one dropped).
  if (state?.recoveredAt != null) {
    // It had left its incident: count up afresh, carrying the incident's start (used only if it rejoins).
    const fresh = decideToolOutcomeAlert(null, ev, now);
    return state.failingSince === null || !fresh.next ? fresh : { ...fresh, next: { ...fresh.next, carriedSince: state.failingSince } };
  }

  if (announced) {
    // The daily reminder's evidence (readReminderDue decides, the daily combined message sends).
    const kinds = addKind(state.kinds, kind);
    if (state.failedAgainAt !== null) return kinds.length === state.kinds.length ? {} : { next: { ...state, kinds } };
    return { next: { ...state, kinds, failedAgainAt: now } };
  }

  const window = (state?.pendingReads ?? []).filter((p) => p.at <= now && now - p.at < READ_WINDOW_MS);
  window.push({ at: now, kind: kind ?? null });
  if (window.length >= READ_THRESHOLD) {
    const kinds = window.reduce<ToolKind[]>((acc, p) => addKind(acc, p.kind), []);
    return {
      alert: {
        key: toolOutcomeFailedAlertKey(userId, family),
        subject: `Agent ${family} tool failing (read)`,
        body: `The voice agent's ${family} tool could not complete a read ${window.length} times within 30 minutes (${kindsText(kinds)}) for account ${userId}. Its calls may not get ${family} answers until this is fixed.`,
        dedupMs: HOUR_MS,
        severity: "warning",
      },
      next: { pendingReads: [], failingSince: window[0].at, lastAlertAt: now, access: "read", kinds, failedAgainAt: null, recoveredAt: null, ...(state?.carriedSince !== undefined ? { carriedSince: state.carriedSince } : {}) },
      collapse: "transition",
    };
  }
  return { next: { pendingReads: window, failingSince: null, lastAlertAt: null, access: null, kinds: [], failedAgainAt: null, recoveredAt: null, ...(state?.carriedSince !== undefined ? { carriedSince: state.carriedSince } : {}) } };
}

/** One family of an account incident, as the « OK again » lists it. */
export type IncidentMember<S> = { family: ToolFamily; state: S };

/**
 * The READ incident's « OK again » (info), ONE per account incident, sent
 * when every family in it recovered: the families, since when (the
 * incident's start: the earliest family's), the kind classes seen. Reads
 * track no failure count (the read state keeps only the pending reads of
 * its threshold), so none is given.
 */
export function readIncidentRecoveredArgs(userId: string, members: IncidentMember<ToolOutcomeState>[], now: number): AlertArgs {
  const families = members.map((m) => m.family).join(", ");
  const since = Math.min(...members.map((m) => m.state.failingSince ?? now));
  const at = Math.max(...members.map((m) => m.state.recoveredAt ?? now));
  const kinds = members.reduce<ToolKind[]>((acc, m) => m.state.kinds.reduce((a, k) => addKind(a, k), acc), []);
  return {
    key: `tool_outcome_recovered:${userId}:${utcHour(now)}`,
    subject: `Agent tool reads OK again (${families})`,
    body: `The voice agent's tool reads work again for account ${userId}: ${families}, failing since ${utcText(since)} (${kindsText(kinds)}), OK again at ${utcText(at)}.`,
    dedupMs: HOUR_MS,
    severity: "info",
  };
}

/** The WRITE incident's « OK again » (info): the families, since when, the unconfirmed writes it held in total. */
export function writeIncidentRecoveredArgs(userId: string, members: IncidentMember<WriteState>[], now: number): AlertArgs {
  const families = members.map((m) => m.family).join(", ");
  const since = Math.min(...members.map((m) => m.state.failingSince));
  const at = Math.max(...members.map((m) => m.state.recoveredAt ?? now));
  const count = members.reduce((n, m) => n + m.state.count, 0);
  return {
    key: `tool_outcome_write_recovered:${userId}:${utcHour(now)}`,
    subject: `Agent tool writes OK again (${families})`,
    body: `Writes by the voice agent are confirmed again for account ${userId}: ${families}; ${count} unconfirmed writes in total since ${iso(since)}, OK again at ${iso(at)}.`,
    dedupMs: HOUR_MS,
    severity: "info",
  };
}

/** A read state announced as failing, and not recovered. */
export function readFailing(state: ToolOutcomeState | null): state is ToolOutcomeState & { failingSince: number; lastAlertAt: number } {
  return state !== null && state.failingSince !== null && state.lastAlertAt !== null && state.recoveredAt == null;
}

/** The read reminder, pure: due 24 h after the last alert when a read failed since; its line part. */
export function readReminderDue(state: ToolOutcomeState, family: ToolFamily, now: number): { text: string; early: boolean } | null {
  if (!readFailing(state) || state.failedAgainAt === null) return null;
  const timing = reminderTiming(state.lastAlertAt, REMINDER_AFTER_MS, now);
  if (!timing) return null;
  return { early: timing === "early", text: `${family} (${state.access ?? "read"}) failing since ${utcText(state.failingSince)} (${kindsText(state.kinds)})` };
}

// ── The write state ────────────────────────────────────────────────────────

export type WriteState = {
  /** The transition (epoch ms). */
  failingSince: number;
  /** The transition alert or the last reminder that went out (epoch ms). */
  lastAlertAt: number;
  /** Write not_known since the transition, the transition included. */
  count: number;
  /** The last write not_known (epoch ms): the 3-day close counts from it. */
  lastNotKnownAt: number;
  /** The recovery evidence (a write done) whose « OK again » is held; absent = none (see ToolOutcomeState.recoveredAt). */
  recoveredAt?: number;
};

/** A stored value that isn't a valid write state counts as no state. */
export function parseWriteState(raw: string | null): WriteState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { failingSince, lastAlertAt, count, lastNotKnownAt, recoveredAt } = v;
    if (!isNum(failingSince) || !isNum(lastAlertAt) || !isNum(count) || !isNum(lastNotKnownAt)) return null;
    if (!(recoveredAt === undefined || recoveredAt === null || isNum(recoveredAt))) return null;
    return { failingSince, lastAlertAt, count, lastNotKnownAt, ...(isNum(recoveredAt) ? { recoveredAt } : {}) };
  } catch {
    return null;
  }
}

/** The write transition alert (critical: it ignores quiet hours). */
export function writeAlertArgs(userId: string, family: ToolFamily, kind: ToolKind | undefined): AlertArgs {
  return {
    key: toolOutcomeWriteAlertKey(userId, family),
    subject: `Agent ${family} tool failing (write)`,
    body: `A ${family} write by the voice agent ended with an unknown outcome (${kindsText(addKind([], kind))}) for account ${userId}: the change may not have been saved. Check the account's ${family} connection. Further unconfirmed writes are counted, not alerted one by one.`,
    dedupMs: HOUR_MS,
    severity: "critical",
  };
}

export type WriteInput = { type: "not_known"; kind?: ToolKind } | { type: "done" } | { type: "tick" };

/** A daily line part decided by a tick: the reminder or the 3-day close. */
export type WriteDue = { type: "reminder" | "close"; text: string; severity: "warning" | "info"; early?: true };

/**
 * The WRITE rules, pure: the write state of one account × family, an input
 * (a write not_known, a write done, or a daily tick), a fixed instant → the
 * alert (if any; a tick gives a `due` line for the combined message instead),
 * the next state (undefined = unchanged, null = clear), and whether it is a
 * transition (the caller then applies the collapse).
 */
export function decideWriteState(
  state: WriteState | null,
  input: WriteInput,
  ctx: { userId: string; family: ToolFamily },
  now: number,
): { alert?: AlertArgs; due?: WriteDue; next?: WriteState | null; transition?: true; held?: WriteState } {
  const { userId, family } = ctx;
  const quiet = state !== null && now - state.lastNotKnownAt >= WRITE_QUIET_CLOSE_MS;
  if (input.type === "not_known") {
    if (input.kind === "repeat") return {};
    // No incident, a quiet one, or one recovered whose « OK again » is still held → a NEW incident.
    if (state === null || quiet || state.recoveredAt !== undefined) {
      return { alert: writeAlertArgs(userId, family, input.kind), next: { failingSince: now, lastAlertAt: now, count: 1, lastNotKnownAt: now }, transition: true };
    }
    return { next: { ...state, count: state.count + 1, lastNotKnownAt: now } };
  }
  if (state === null) return {};
  if (input.type === "done") {
    const recoveredAt = state.recoveredAt ?? now;
    return {
      alert: {
        key: `tool_outcome_write_recovered:${userId}:${family}:${utcHour(now)}`,
        subject: `Agent ${family} writes OK again`,
        body: `A ${family} write by the voice agent is confirmed again for account ${userId}: ${state.count} unconfirmed since ${iso(state.failingSince)}, OK again at ${iso(recoveredAt)}.`,
        dedupMs: HOUR_MS,
        severity: "info",
      },
      next: null,
      held: { ...state, recoveredAt },
    };
  }
  // Recovered, its « OK again » held: no reminder, no close (releaseHeldToolOutcomeRecoveries sends it).
  if (state.recoveredAt !== undefined) return {};
  if (quiet) {
    return {
      due: {
        type: "close",
        text: `${family} writes: no unconfirmed write for 3 days, closed; ${state.count} in total since ${iso(state.failingSince)} (the last at ${iso(state.lastNotKnownAt)})`,
        severity: "info",
      },
      next: null,
    };
  }
  const timing = reminderTiming(state.lastAlertAt, REMINDER_AFTER_MS, now);
  if (!timing) return {};
  return {
    due: {
      type: "reminder",
      text: `${family}: ${state.count} unconfirmed writes since ${iso(state.failingSince)} (the last at ${iso(state.lastNotKnownAt)})`,
      severity: "warning",
      ...(timing === "early" ? { early: true as const } : {}),
    },
    next: { ...state, lastAlertAt: now },
  };
}

// ── The collapse messages (lib/agent/alert-grouping.ts) ──────────────────

function listBody(lines: string[]): string {
  return lines.map((l) => `- ${l}`).join("\n");
}

/** The read transitions' collapse: ONE « reads failing on N accounts » (warning). */
export function readCollapseArgs(lines: string[], accounts: number, now: number): AlertArgs {
  return {
    key: collapseAlertKey("tool_outcome_read", now),
    subject: `Agent reads failing on ${accounts} accounts`,
    body: `In the UTC hour ${utcHour(now)}:00, agent tool reads started failing on ${accounts} accounts:\n${listBody(lines)}\nA shared cause is likely. Further accounts starting to fail this hour are not alerted one by one (their incidents are still tracked).`,
    dedupMs: HOUR_MS,
    severity: "warning",
  };
}

/** The write transitions' collapse: ONE « unconfirmed writes on several accounts » (critical). */
export function writeCollapseArgs(lines: string[], accounts: number, now: number): AlertArgs {
  return {
    key: toolOutcomeWriteCollapseKey(now),
    subject: `Unconfirmed writes on several accounts: ${accounts}`,
    body: `In the UTC hour ${utcHour(now)}:00, agent writes started failing with an unknown outcome on ${accounts} accounts:\n${listBody(lines)}\nA shared cause is likely. Further accounts starting to fail this hour are not alerted one by one (their incidents are still tracked).`,
    dedupMs: HOUR_MS,
    severity: "critical",
  };
}

/** The recoveries' collapse, reads or writes: ONE « N accounts recovered » (info). */
export function recoveryCollapseArgs(access: ToolAccess, lines: string[], accounts: number, now: number): AlertArgs {
  const kind = access === "read" ? "tool_outcome_read_recovered" : "tool_outcome_write_recovered";
  return {
    key: collapseAlertKey(kind, now),
    subject: `${accounts} accounts recovered: agent ${access}s OK again`,
    body: `In the UTC hour ${utcHour(now)}:00, agent tool ${access}s work again on ${accounts} accounts:\n${listBody(lines)}\nFurther accounts recovering this hour are not announced one by one.`,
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

/** Splits `<prefix><userId>:<family>`; null when the family is not a known one. */
function splitStateKey(key: string, prefix: string): { userId: string; family: ToolFamily } | null {
  const rest = key.slice(prefix.length);
  const i = rest.lastIndexOf(":");
  const family = rest.slice(i + 1);
  if (i <= 0 || !(TOOL_FAMILIES as readonly string[]).includes(family)) return null;
  return { userId: rest.slice(0, i), family: family as ToolFamily };
}

/** The read state store (+ the daily pass's list), injectable so unit tests run without a database. */
export type ToolOutcomeStateStore = {
  read: (userId: string, family: ToolFamily) => Promise<ToolOutcomeState | null>;
  write: (userId: string, family: ToolFamily, state: ToolOutcomeState) => Promise<void>;
  clear: (userId: string, family: ToolFamily) => Promise<void>;
  /** Every stored read state; `state` null = a row that cannot be read (skipped, logged). */
  list: () => Promise<Array<{ userId: string; family: ToolFamily; state: ToolOutcomeState | null }>>;
};

export const dbToolOutcomeStateStore: ToolOutcomeStateStore = {
  async read(userId, family) {
    return parseToolOutcomeState(await readSetting(toolOutcomeStateKey(userId, family)));
  },
  async write(userId, family, state) {
    await writeSetting(toolOutcomeStateKey(userId, family), JSON.stringify(state));
  },
  async clear(userId, family) {
    await db.delete(appSettings).where(eq(appSettings.key, toolOutcomeStateKey(userId, family)));
  },
  async list() {
    const rows = await db.select({ key: appSettings.key, value: appSettings.value }).from(appSettings).where(like(appSettings.key, `${READ_STATE_PREFIX}%`));
    const out: Array<{ userId: string; family: ToolFamily; state: ToolOutcomeState | null }> = [];
    for (const r of rows) {
      const id = splitStateKey(r.key, READ_STATE_PREFIX);
      if (id) out.push({ ...id, state: parseToolOutcomeState(r.value) });
    }
    return out;
  },
};

/** The write state store (+ the daily pass's list), injectable for tests. */
export type WriteStateStore = {
  read: (userId: string, family: ToolFamily) => Promise<WriteState | null>;
  write: (userId: string, family: ToolFamily, state: WriteState) => Promise<void>;
  clear: (userId: string, family: ToolFamily) => Promise<void>;
  /** Every stored write state; `state` null = a row that cannot be read (skipped, logged). */
  list: () => Promise<Array<{ userId: string; family: ToolFamily; state: WriteState | null }>>;
};

export const dbWriteStateStore: WriteStateStore = {
  async read(userId, family) {
    return parseWriteState(await readSetting(toolOutcomeWriteStateKey(userId, family)));
  },
  async write(userId, family, state) {
    await writeSetting(toolOutcomeWriteStateKey(userId, family), JSON.stringify(state));
  },
  async clear(userId, family) {
    await db.delete(appSettings).where(eq(appSettings.key, toolOutcomeWriteStateKey(userId, family)));
  },
  async list() {
    const rows = await db.select({ key: appSettings.key, value: appSettings.value }).from(appSettings).where(like(appSettings.key, `${WRITE_STATE_PREFIX}%`));
    const out: Array<{ userId: string; family: ToolFamily; state: WriteState | null }> = [];
    for (const r of rows) {
      const id = splitStateKey(r.key, WRITE_STATE_PREFIX);
      if (id) out.push({ ...id, state: parseWriteState(r.value) });
    }
    return out;
  },
};

export type ToolOutcomeAlertDeps = {
  alert: (args: AlertArgs) => Promise<unknown>;
  state: ToolOutcomeStateStore;
  writeState: WriteStateStore;
  /** The collapse hour rows of every kind (lib/agent/alert-grouping.ts). */
  hour: CollapseHourStore;
  now: () => number;
};

/** The production deps; tests swap fields in place. */
export const toolOutcomeDeps: ToolOutcomeAlertDeps = {
  alert: (args) => alertAdmins(args),
  state: dbToolOutcomeStateStore,
  writeState: dbWriteStateStore,
  hour: dbCollapseHourStore,
  now: () => Date.now(),
};

// ── IO ─────────────────────────────────────────────────────────────────────

/** The per-process memo of the done paths: "r:"/"w:" + `${userId}:${family}` → when a done last found nothing announced. */
const okCheckedAt = new Map<string, number>();

/** Tests only: forget the done-path memo. */
export function resetToolOutcomeOkMemo(): void {
  okCheckedAt.clear();
}

async function sendSafely(d: ToolOutcomeAlertDeps, args: AlertArgs): Promise<boolean> {
  try {
    return (await d.alert(args)) === true;
  } catch (e) {
    console.warn(`[tool-outcome] alert failed (${errorClass(e)})`);
    return false;
  }
}

async function safely(what: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (e) {
    console.warn(`[tool-outcome] ${what} failed (${errorClass(e)})`);
  }
}

/** One account × family message through its kind's collapse; true = the state may move. */
function collapsed(
  d: ToolOutcomeAlertDeps,
  kind: "tool_outcome_read" | "tool_outcome_write" | "tool_outcome_read_recovered" | "tool_outcome_write_recovered",
  userId: string,
  family: ToolFamily,
  single: AlertArgs,
  now: number,
  joined = false,
): Promise<boolean> {
  const collapse = (lines: string[], accounts: number) =>
    kind === "tool_outcome_read"
      ? readCollapseArgs(lines, accounts, now)
      : kind === "tool_outcome_write"
        ? writeCollapseArgs(lines, accounts, now)
        : recoveryCollapseArgs(kind === "tool_outcome_read_recovered" ? "read" : "write", lines, accounts, now);
  // A second family of an account already alerted this hour is folded into that account's message.
  return runCollapsed({ kind, account: userId, detail: family, joined, single, collapse, hour: d.hour, send: (a) => sendSafely(d, a), now, tag: "tool-outcome" });
}

/** An account incident's message through its kind's collapse (detail = its families); true = the states may move. */
function collapsedDetail(d: ToolOutcomeAlertDeps, kind: "tool_outcome_read_recovered" | "tool_outcome_write_recovered", userId: string, detail: string, single: AlertArgs, now: number): Promise<boolean> {
  const collapse = (lines: string[], accounts: number) => recoveryCollapseArgs(kind === "tool_outcome_read_recovered" ? "read" : "write", lines, accounts, now);
  return runCollapsed({ kind, account: userId, detail, single, collapse, hour: d.hour, send: (a) => sendSafely(d, a), now, tag: "tool-outcome" });
}

/** A write state still failing: not recovered, not quiet for 3 days. */
function writeFailing(state: WriteState | null, now: number): boolean {
  return state !== null && state.recoveredAt === undefined && now - state.lastNotKnownAt < WRITE_QUIET_CLOSE_MS;
}

/**
 * THE PER-ACCOUNT INCIDENT: is another family of this account already
 * announced as failing for this access? Then a new family's transition sends
 * nothing: the family joins the account's incident (its own state is still
 * announced, so it shows in the account's reminder line and gets its own
 * « OK again »). Fail-open: a state that can't be read counts as not failing
 * (the transition alert goes out).
 */
async function accountAlreadyFailing(d: ToolOutcomeAlertDeps, access: ToolAccess, userId: string, family: ToolFamily, now: number): Promise<boolean> {
  for (const other of TOOL_FAMILIES) {
    if (other === family) continue;
    try {
      if (access === "read" ? readFailing(await d.state.read(userId, other)) : writeFailing(await d.writeState.read(userId, other), now)) return true;
    } catch (e) {
      console.warn(`[tool-outcome] ${access} state read failed (${errorClass(e)})`);
    }
  }
  return false;
}

/** One sanitized tool_outcome event of `userId`: the read state, then the write state. Never throws. */
export async function onToolOutcome(args: { userId: string; fields: ToolOutcomeFields }, d: ToolOutcomeAlertDeps = toolOutcomeDeps): Promise<void> {
  try {
    const { family, access, outcome, kind } = args.fields;
    if (family === "other" || access === "other" || outcome === "other") return;
    if (outcome === "not_known" && kind === "repeat") return;
    const now = d.now();
    if (outcome === "not_known" && access === "write") {
      await onWriteNotKnown(args, family, d, now);
      return;
    }
    // A done (any access) may recover a read incident; only a WRITE done a write one.
    await onReadSide(args, family, d, now);
    if (outcome === "done" && access === "write") await onWriteDone(args.userId, family, d, now);
  } catch (e) {
    console.warn(`[tool-outcome] handler failed (${errorClass(e)})`);
  }
}

/** One access's per-family states seen as account incidents (the « OK again » unit). */
type IncidentOps<S> = {
  access: ToolAccess;
  kind: "tool_outcome_read_recovered" | "tool_outcome_write_recovered";
  read: (u: string, f: ToolFamily) => Promise<S | null>;
  write: (u: string, f: ToolFamily, s: S) => Promise<void>;
  clear: (u: string, f: ToolFamily) => Promise<void>;
  list: () => Promise<Array<{ userId: string; family: ToolFamily; state: S | null }>>;
  /** In an incident: announced, failing or recovered. */
  member: (s: S, now: number) => boolean;
  recoveredAt: (s: S) => number | null;
  recovered: (s: S, at: number) => S;
  args: (userId: string, members: IncidentMember<S>[], now: number) => AlertArgs;
};

function readOps(d: ToolOutcomeAlertDeps): IncidentOps<ToolOutcomeState> {
  return {
    access: "read",
    kind: "tool_outcome_read_recovered",
    read: (u, f) => d.state.read(u, f),
    write: (u, f, st) => d.state.write(u, f, st),
    clear: (u, f) => d.state.clear(u, f),
    list: () => d.state.list(),
    member: (st) => st.failingSince !== null && st.lastAlertAt !== null,
    recoveredAt: (st) => st.recoveredAt ?? null,
    recovered: (st, at) => ({ ...st, recoveredAt: at }),
    args: readIncidentRecoveredArgs,
  };
}

function writeOps(d: ToolOutcomeAlertDeps): IncidentOps<WriteState> {
  return {
    access: "write",
    kind: "tool_outcome_write_recovered",
    read: (u, f) => d.writeState.read(u, f),
    write: (u, f, st) => d.writeState.write(u, f, st),
    clear: (u, f) => d.writeState.clear(u, f),
    list: () => d.writeState.list(),
    member: (st, now) => st.recoveredAt !== undefined || now - st.lastNotKnownAt < WRITE_QUIET_CLOSE_MS,
    recoveredAt: (st) => st.recoveredAt ?? null,
    recovered: (st, at) => ({ ...st, recoveredAt: at }),
    args: writeIncidentRecoveredArgs,
  };
}

/**
 * The account's incident for one access: every family state in it (failing
 * or recovered). Fail-open: a sibling that can't be read is left out.
 */
async function incidentMembers<S>(ops: IncidentOps<S>, userId: string, family: ToolFamily, own: S, now: number): Promise<IncidentMember<S>[]> {
  const out: IncidentMember<S>[] = [];
  for (const f of TOOL_FAMILIES) {
    if (f === family) {
      out.push({ family, state: own });
      continue;
    }
    try {
      const st = await ops.read(userId, f);
      if (st && ops.member(st, now)) out.push({ family: f, state: st });
    } catch (e) {
      console.warn(`[tool-outcome] ${ops.access} state read failed (${errorClass(e)})`);
    }
  }
  return out;
}

/**
 * THE INCIDENT « OK AGAIN »: a family of an announced incident recovered.
 * While another family of that account (same access) still fails, the
 * family just LEAVES the incident (recoveredAt; no message; it drops out of
 * the reminder line). When it was the last one, ONE « OK again » for the
 * whole incident (its families, since when, counts) through the recovery
 * collapse, then every family state cleared. Not sent (quiet hours, a failed
 * send): the evidence stays recorded (recoveredAt) and the monitor tick
 * releases it (releaseHeldToolOutcomeRecoveries). Returns false when held.
 */
async function recoverFamily<S>(d: ToolOutcomeAlertDeps, ops: IncidentOps<S>, userId: string, family: ToolFamily, state: S, now: number): Promise<boolean> {
  const own = ops.recoveredAt(state) === null ? ops.recovered(state, now) : state;
  const members = await incidentMembers(ops, userId, family, own, now);
  if (members.some((m) => ops.recoveredAt(m.state) === null)) {
    if (ops.recoveredAt(state) === null) await safely(`${ops.access} state write`, () => ops.write(userId, family, own));
    return true;
  }
  const families = members.map((m) => m.family).join(", ");
  const sent = await collapsedDetail(d, ops.kind, userId, families, ops.args(userId, members, now), now);
  if (!sent) {
    if (ops.recoveredAt(state) === null) await safely("held recovery write", () => ops.write(userId, family, own));
    return false;
  }
  for (const m of members) {
    const at = ops.recoveredAt(m.state);
    await safely(`${ops.access} state clear`, async () => {
      // The family read now (another process may have moved it): cleared only if still in this incident.
      const cur = m.family === family ? state : await ops.read(userId, m.family);
      if (cur && (m.family === family || ops.recoveredAt(cur) === at)) await ops.clear(userId, m.family);
    });
  }
  return true;
}

/** A new incident (not joined): the families of the previous one still held recovered are dropped with it. */
async function dropHeldSiblings<S>(ops: IncidentOps<S>, userId: string, family: ToolFamily): Promise<void> {
  for (const f of TOOL_FAMILIES) {
    if (f === family) continue;
    await safely(`${ops.access} held sibling clear`, async () => {
      const st = await ops.read(userId, f);
      if (st && ops.recoveredAt(st) !== null) await ops.clear(userId, f);
    });
  }
}

async function onReadSide(args: { userId: string; fields: ToolOutcomeFields }, family: ToolFamily, d: ToolOutcomeAlertDeps, now: number): Promise<void> {
  const memoKey = `r:${args.userId}:${family}`;
  const done = args.fields.outcome === "done";
  if (done) {
    const checked = okCheckedAt.get(memoKey);
    if (checked !== undefined && now - checked < OK_RECHECK_MS) return;
  } else {
    okCheckedAt.delete(memoKey);
  }
  let state: ToolOutcomeState | null;
  try {
    state = await d.state.read(args.userId, family);
  } catch (e) {
    // Fail-open: a read has nothing to count against; a done nothing to recover.
    console.warn(`[tool-outcome] alert state read failed (${errorClass(e)})`);
    if (done) okCheckedAt.set(memoKey, now);
    return;
  }
  const decided = decideToolOutcomeAlert(state, args, now);
  if (decided.collapse === "recovery") {
    // Held: no memo, the next done (or the monitor tick) retries.
    if (await recoverFamily(d, readOps(d), args.userId, family, state!, now)) okCheckedAt.set(memoKey, now);
    return;
  }
  if (decided.alert) {
    const joins = await accountAlreadyFailing(d, "read", args.userId, family, now);
    // Not sent (quiet hours, no channel, the ledger holding the slot): the state stays, the next event
    // retries (after quiet hours, through the same collapse).
    if (!(await collapsed(d, "tool_outcome_read", args.userId, family, decided.alert, now, joins))) return;
    if (!joins) await dropHeldSiblings(readOps(d), args.userId, family);
    const reached = decided.next;
    if (reached) {
      // A rejoin keeps the incident's ORIGINAL start; a new incident drops the carried one.
      const { carriedSince, ...rest } = reached;
      decided.next = joins && carriedSince !== undefined ? { ...rest, failingSince: Math.min(carriedSince, rest.failingSince ?? carriedSince) } : rest;
    }
  }
  const next = decided.next;
  if (next !== undefined) await safely("alert state write", () => (next === null ? d.state.clear(args.userId, family) : d.state.write(args.userId, family, next)));
  if (done) okCheckedAt.set(memoKey, now);
}

async function onWriteDone(userId: string, family: ToolFamily, d: ToolOutcomeAlertDeps, now: number): Promise<void> {
  const memoKey = `w:${userId}:${family}`;
  const checked = okCheckedAt.get(memoKey);
  if (checked !== undefined && now - checked < OK_RECHECK_MS) return;
  let state: WriteState | null;
  try {
    state = await d.writeState.read(userId, family);
  } catch (e) {
    console.warn(`[tool-outcome] write state read failed (${errorClass(e)})`);
    okCheckedAt.set(memoKey, now);
    return;
  }
  if (state !== null && !(await recoverFamily(d, writeOps(d), userId, family, state, now))) return;
  okCheckedAt.set(memoKey, now);
}

/** A write not_known: count it, or on a TRANSITION alert (per account / collapse / folded / muted) and announce. */
async function onWriteNotKnown(args: { userId: string; fields: ToolOutcomeFields }, family: ToolFamily, d: ToolOutcomeAlertDeps, now: number): Promise<void> {
  const { userId } = args;
  okCheckedAt.delete(`w:${userId}:${family}`);
  let state: WriteState | null;
  try {
    state = await d.writeState.read(userId, family);
  } catch (e) {
    // Fail-open: the transition alert, at most once a day per account × family.
    console.warn(`[tool-outcome] write state read failed (${errorClass(e)})`);
    await sendSafely(d, { ...writeAlertArgs(userId, family, args.fields.kind), dedupMs: DAY_MS });
    return;
  }
  const decided = decideWriteState(state, { type: "not_known", kind: args.fields.kind }, { userId, family }, now);
  const next = decided.next;
  if (!next) return;
  // Another family of the account already failing: this one joins the account's incident, no alert.
  // Otherwise not sent: neither the hour row nor the state change, the next write retries.
  let toWrite: WriteState = next;
  if (decided.transition) {
    const joins = await accountAlreadyFailing(d, "write", userId, family, now);
    if (!(await collapsed(d, "tool_outcome_write", userId, family, decided.alert!, now, joins))) return;
    if (!joins) await dropHeldSiblings(writeOps(d), userId, family);
    // A family that had left a STILL-OPEN incident fails again: it rejoins CARRYING its count and its
    // start, so the incident's « OK again » totals every unconfirmed write since the incident started.
    else if (state !== null && state.recoveredAt !== undefined) {
      toWrite = { failingSince: state.failingSince, lastAlertAt: state.lastAlertAt, count: state.count + next.count, lastNotKnownAt: now };
    }
  }
  // Counted, or sent per account / as the collapse / folded / muted: the incident is tracked.
  await safely("write state write", () => d.writeState.write(userId, family, toWrite));
}

// ── The daily combined message: what this module hands it ─────────────────

/**
 * Every read and write incident whose daily reminder or 3-day close is due
 * at `now`, as line parts for the combined message (lib/agent/daily-reminders.ts).
 * Each item's commit applies its state change on the CURRENT row (re-read:
 * an event in between is kept; a row that changed incident is left alone).
 * An unreadable row is skipped (logged). Throws only when a list throws.
 */
export async function collectToolOutcomeDue(d: ToolOutcomeAlertDeps, now: number): Promise<DueItem[]> {
  const items: DueItem[] = [];
  let skipped = 0;
  for (const r of await d.state.list()) {
    if (!r.state) {
      skipped++;
      continue;
    }
    const due = readReminderDue(r.state, r.family, now);
    if (!due) continue;
    const since = r.state.failingSince;
    items.push({
      section: "tool_outcome_read",
      account: r.userId,
      text: due.text,
      severity: "warning",
      early: due.early,
      commit: async () => {
        const cur = await d.state.read(r.userId, r.family);
        if (!cur || cur.failingSince !== since) return;
        await d.state.write(r.userId, r.family, { ...cur, lastAlertAt: now, failedAgainAt: null });
      },
    });
  }
  for (const r of await d.writeState.list()) {
    if (!r.state) {
      skipped++;
      continue;
    }
    const decided = decideWriteState(r.state, { type: "tick" }, { userId: r.userId, family: r.family }, now);
    if (!decided.due) continue;
    const listed = r.state;
    const close = decided.due.type === "close";
    items.push({
      section: close ? "closed" : "tool_outcome_write",
      account: r.userId,
      text: decided.due.text,
      severity: decided.due.severity,
      early: decided.due.early === true,
      commit: async () => {
        const cur = await d.writeState.read(r.userId, r.family);
        if (!cur || cur.failingSince !== listed.failingSince) return;
        if (close) {
          // A write not_known since the listing: not quiet any more, kept open.
          if (cur.lastNotKnownAt === listed.lastNotKnownAt) await d.writeState.clear(r.userId, r.family);
          return;
        }
        await d.writeState.write(r.userId, r.family, { ...cur, lastAlertAt: now });
      },
    });
  }
  if (skipped) console.warn(`[tool-outcome] daily pass: ${skipped} unreadable state row(s) skipped`);
  return items;
}

/**
 * The monitor tick: every account incident whose families have ALL
 * recovered but whose « OK again » was held (quiet hours, a failed send)
 * goes out through the SAME recovery collapse, and only then are its states
 * cleared (a family replaced meanwhile by a new failure is left alone).
 * Never throws; returns the incidents released (sent, collapsed or muted).
 */
export async function releaseHeldToolOutcomeRecoveries(d: ToolOutcomeAlertDeps, now: number): Promise<number> {
  return (await releaseHeld(d, readOps(d), now)) + (await releaseHeld(d, writeOps(d), now));
}

/** Every account incident of one access whose families have ALL recovered: its « OK again », then cleared. */
async function releaseHeld<S>(d: ToolOutcomeAlertDeps, ops: IncidentOps<S>, now: number): Promise<number> {
  let released = 0;
  try {
    const byAccount = new Map<string, IncidentMember<S>[]>();
    for (const r of await ops.list()) {
      if (!r.state || !ops.member(r.state, now)) continue;
      byAccount.set(r.userId, [...(byAccount.get(r.userId) ?? []), { family: r.family, state: r.state }]);
    }
    for (const [userId, members] of byAccount) {
      if (members.some((m) => ops.recoveredAt(m.state) === null)) continue;
      const families = members.map((m) => m.family).join(", ");
      if (!(await collapsedDetail(d, ops.kind, userId, families, ops.args(userId, members, now), now))) continue;
      released++;
      for (const m of members) {
        const at = ops.recoveredAt(m.state);
        await safely("held recovery clear", async () => {
          const cur = await ops.read(userId, m.family);
          if (cur && ops.recoveredAt(cur) === at) await ops.clear(userId, m.family);
        });
      }
    }
  } catch (e) {
    console.warn(`[tool-outcome] ${ops.access} release failed (${errorClass(e)})`);
  }
  return released;
}

// The side effects in flight, so a test can wait for them (the intake never does).
const inFlight = new Set<Promise<unknown>>();

/**
 * The intake's entry: fires onToolOutcome and forgets it. Synchronous, never
 * throws; the returned promise is for tests only.
 */
export function fireToolOutcomeAlert(args: { userId: string; fields: ToolOutcomeFields }): Promise<boolean> {
  const p = fireSafely(() => onToolOutcome(args, toolOutcomeDeps));
  inFlight.add(p);
  void p.finally(() => inFlight.delete(p));
  return p;
}

/** Tests only: wait until every fired handler settled. */
export async function toolOutcomeAlertsSettled(): Promise<void> {
  while (inFlight.size) await Promise.all([...inFlight]);
}

/** Tests only: forget hung handlers (a later settle would wait for ever). */
export function forgetToolOutcomeAlertsInFlight(): void {
  inFlight.clear();
}

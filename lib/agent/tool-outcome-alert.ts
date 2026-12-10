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
// = { pendingReads, failingSince, lastAlertAt, access, kinds }):
//   - 3 not_known (access read) strictly within 30 minutes → ONE « failing »
//     warning; fewer, or spread wider → nothing (pending reads kept).
//   - announced and still failing → nothing, except ONE « still failing »
//     reminder a day (on the next read not_known 24 h after the last alert).
//   - the first done (any access) after an announced read failure → ONE
//     « OK again »; a done without one → nothing.
//
// WRITES (decideWriteState; app_settings `tool_outcome_write_state:<userId>:<family>`
// = { failingSince, lastAlertAt, count, lastNotKnownAt }), separate from the
// read state, so a read incident never mutes a write:
//   - TRANSITION: the first write not_known with no write state → the
//     « failing (write) » alert at once, severity "critical" (it ignores quiet
//     hours, lib/monitoring-rules.ts shouldDeliver); count = 1.
//   - announced: NO alert per write; count + 1, lastNotKnownAt = now.
//   - the DAILY reminder (warning, quiet hours apply), 24 h after the last
//     alert / reminder, by the monitor sweep (sweepToolOutcomeWriteStates,
//     lib/monitoring.ts runMonitorTick): « still N unconfirmed writes since <ISO> ».
//   - QUIET ACCOUNT: no write not_known for WRITE_QUIET_CLOSE_MS (3 days)
//     after lastNotKnownAt → ONE closing line (« no unconfirmed write for 3
//     days … N in total since <ISO> »), the state cleared; a later not_known is
//     a new transition (also when the sweep missed the close).
//   - « OK again » ONLY on the first done with access WRITE (count + since).
//   - GLOBAL COLLAPSE (decideWriteAlert), transitions only: once transitions
//     alerted for WRITE_COLLAPSE_ACCOUNTS distinct accounts in one UTC hour,
//     the next account's transition sends ONE « unconfirmed writes on several
//     accounts: <count> » (the count at send time) and further transitions
//     that hour are muted. A collapsed / muted transition still announces its
//     write state (its reminders and « OK again » work). The hour's
//     transitions: app_settings `tool_outcome_write_hour:<YYYY-MM-DDTHH>` =
//     { alerted: ["<userId>:<family>"], collapsedAt }; writing a NEW hour row
//     prunes the rows older than 7 days (fail-open).
//
// Every send goes through the alert ledger (lib/alerts.ts); a send that
// doesn't go out leaves the state as it was (the next event / sweep retries).
// A done reads each state at most once an hour per account × family per
// process (OK_RECHECK_MS) unless this process saw a failure of that state.
//
// OFF THE CALL PATH: /api/events fires onToolOutcome and forgets it
// (fireToolOutcomeAlert → lib/agent/fire-safely.ts): a throwing or hanging
// state read or alert never delays nor changes the intake's answer.
// FAIL-OPEN: the write state unreadable on a write not_known → the
// transition alert on a 24 h ledger window; the hour row unreadable → the
// per-account transition (no collapse); a read state unreadable on a read,
// or any state on a done or a sweep → nothing. A state write failure is
// logged. Nothing here ever throws.
// The alerts name the family, read / write, the kind classes, counts, dates
// and the account id: never a message nor caller data.

import { and, eq, like, lt } from "drizzle-orm";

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
/** Distinct accounts with a write transition alert in one UTC hour before the collapse. */
export const WRITE_COLLAPSE_ACCOUNTS = 3;
/** Collapse hour rows older than this are pruned. */
export const WRITE_HOUR_KEEP_MS = 7 * DAY_MS;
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

function utcHour(t: number): string {
  return new Date(t).toISOString().slice(0, 13);
}

function utcDay(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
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
  return `tool_outcome_write_collapse:${utcHour(now)}`;
}

const WRITE_HOUR_PREFIX = "tool_outcome_write_hour:";

/** The app_settings key of one UTC hour's write transitions (the collapse counter). */
export function toolOutcomeWriteHourKey(now: number): string {
  return `${WRITE_HOUR_PREFIX}${utcHour(now)}`;
}

/** The app_settings key holding one account × family READ state. */
export function toolOutcomeStateKey(userId: string, family: ToolFamily): string {
  return `tool_outcome_state:${userId}:${family}`;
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
};

const KIND_SET = new Set<string>([...TOOL_KINDS, "other"]);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A stored value that isn't a valid state counts as no state. */
export function parseToolOutcomeState(raw: string | null): ToolOutcomeState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { pendingReads, failingSince, lastAlertAt, access, kinds } = v;
    if (!Array.isArray(pendingReads) || !Array.isArray(kinds)) return null;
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
    return {
      alert: {
        key: `tool_outcome_recovered:${userId}:${family}:${utcHour(now)}`,
        subject: `Agent ${family} tool OK again`,
        body: `The voice agent's ${family} tool works again for account ${userId} (failing since ${utcText(state.failingSince!)}, OK again at ${utcText(now)}).`,
        dedupMs: HOUR_MS,
        severity: "info",
      },
      next: null,
    };
  }

  if (kind === "repeat" || access === "write") return {};

  if (announced) {
    if (now - state.lastAlertAt! < REMINDER_AFTER_MS) return {};
    const kinds = addKind(state.kinds, kind);
    return {
      alert: {
        key: `tool_outcome_failed_reminder:${userId}:${family}:${utcDay(now)}`,
        subject: `Agent ${family} tool still failing since ${utcText(state.failingSince!)}`,
        body: `Daily reminder: the voice agent's ${family} tool (${state.access ?? access}) still fails (${kindsText(kinds)}) for account ${userId}, since ${utcText(state.failingSince!)}.`,
        dedupMs: DAY_MS,
        severity: "warning",
      },
      next: { ...state, lastAlertAt: now, kinds },
    };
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
      next: { pendingReads: [], failingSince: window[0].at, lastAlertAt: now, access: "read", kinds },
    };
  }
  return { next: { pendingReads: window, failingSince: null, lastAlertAt: null, access: null, kinds: [] } };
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
};

/** A stored value that isn't a valid write state counts as no state. */
export function parseWriteState(raw: string | null): WriteState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { failingSince, lastAlertAt, count, lastNotKnownAt } = v;
    if (!isNum(failingSince) || !isNum(lastAlertAt) || !isNum(count) || !isNum(lastNotKnownAt)) return null;
    return { failingSince, lastAlertAt, count, lastNotKnownAt };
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

/**
 * The WRITE rules, pure: the write state of one account × family, an input
 * (a write not_known, a write done, or a sweep tick), a fixed instant → the
 * alert (if any), the next state (undefined = unchanged, null = clear), and
 * whether it is a transition (the caller then applies the collapse).
 */
export function decideWriteState(
  state: WriteState | null,
  input: WriteInput,
  ctx: { userId: string; family: ToolFamily },
  now: number,
): { alert?: AlertArgs; next?: WriteState | null; transition?: true } {
  const { userId, family } = ctx;
  const quiet = state !== null && now - state.lastNotKnownAt >= WRITE_QUIET_CLOSE_MS;
  if (input.type === "not_known") {
    if (input.kind === "repeat") return {};
    if (state === null || quiet) {
      return { alert: writeAlertArgs(userId, family, input.kind), next: { failingSince: now, lastAlertAt: now, count: 1, lastNotKnownAt: now }, transition: true };
    }
    return { next: { ...state, count: state.count + 1, lastNotKnownAt: now } };
  }
  if (state === null) return {};
  if (input.type === "done") {
    return {
      alert: {
        key: `tool_outcome_write_recovered:${userId}:${family}:${utcHour(now)}`,
        subject: `Agent ${family} writes OK again`,
        body: `A ${family} write by the voice agent is confirmed again for account ${userId}: ${state.count} unconfirmed since ${iso(state.failingSince)}, OK again at ${iso(now)}.`,
        dedupMs: HOUR_MS,
        severity: "info",
      },
      next: null,
    };
  }
  if (quiet) {
    return {
      alert: {
        key: `tool_outcome_write_closed:${userId}:${family}:${utcDay(now)}`,
        subject: `Agent ${family} writes: alert closed`,
        body: `Account ${userId}: no unconfirmed write for 3 days on ${family}: closing this alert; ${state.count} in total since ${iso(state.failingSince)} (the last at ${iso(state.lastNotKnownAt)}).`,
        dedupMs: DAY_MS,
        severity: "info",
      },
      next: null,
    };
  }
  if (now - state.lastAlertAt < REMINDER_AFTER_MS) return {};
  return {
    alert: {
      key: `tool_outcome_write_reminder:${userId}:${family}:${utcDay(now)}`,
      subject: `Agent ${family} writes still unconfirmed since ${utcText(state.failingSince)}`,
      body: `Daily reminder, not a new event: account ${userId} has still ${state.count} unconfirmed ${family} writes since ${iso(state.failingSince)} (the last at ${iso(state.lastNotKnownAt)}).`,
      dedupMs: DAY_MS,
      severity: "warning",
    },
    next: { ...state, lastAlertAt: now },
  };
}

// ── The collapse (transitions only) ────────────────────────────────────────

/** One UTC hour of write transitions: who got one ("<userId>:<family>"), and when the collapse went out. */
export type WriteHourState = { alerted: string[]; collapsedAt: number | null };

/** A stored value that isn't a valid hour row counts as an empty hour. */
export function parseWriteHourState(raw: string | null): WriteHourState | null {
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
 * The collapse, pure: the hour row, one write TRANSITION, a fixed instant →
 * the alert (per account, or the collapse; none = muted), the next hour row
 * (to store once the alert went out), and whether it was a per-account alert.
 */
export function decideWriteAlert(
  hour: WriteHourState | null,
  ev: { userId: string; fields: ToolOutcomeFields },
  now: number,
): { alert?: AlertArgs; next?: WriteHourState; perAccount: boolean } {
  const { userId } = ev;
  const { family, access, outcome, kind } = ev.fields;
  if (family === "other" || access !== "write" || outcome !== "not_known" || kind === "repeat") return { perAccount: false };
  const h = hour ?? { alerted: [], collapsedAt: null };
  const id = `${userId}:${family}`;
  if (h.collapsedAt !== null || h.alerted.includes(id)) return { perAccount: false };
  const accounts = [...new Set(h.alerted.map((a) => a.slice(0, a.lastIndexOf(":"))))];
  const next = { alerted: [...h.alerted, id], collapsedAt: h.collapsedAt };
  if (accounts.includes(userId) || accounts.length < WRITE_COLLAPSE_ACCOUNTS) {
    return { alert: writeAlertArgs(userId, family, kind), next, perAccount: true };
  }
  const all = [...accounts, userId];
  const families = [...new Set(next.alerted.map((a) => a.slice(a.lastIndexOf(":") + 1)))];
  return {
    alert: {
      key: toolOutcomeWriteCollapseKey(now),
      subject: `Unconfirmed writes on several accounts: ${all.length}`,
      body: `In the UTC hour ${utcHour(now)}:00, agent writes started failing with an unknown outcome on ${all.length} accounts (${all.join(", ")}; families: ${families.join(", ")}). A shared cause is likely. Further accounts starting to fail this hour are not alerted one by one (their incidents are still tracked).`,
      dedupMs: HOUR_MS,
      severity: "critical",
    },
    next: { ...next, collapsedAt: now },
    perAccount: false,
  };
}

// ── Stores ─────────────────────────────────────────────────────────────────

/** The hour rows of the write collapse, injectable for tests. */
export type WriteHourStore = {
  read: (hourKey: string) => Promise<WriteHourState | null>;
  write: (hourKey: string, state: WriteHourState) => Promise<void>;
  /** Deletes the hour rows whose key sorts before `beforeKey`. */
  prune: (beforeKey: string) => Promise<void>;
};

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

export const dbWriteHourStore: WriteHourStore = {
  async read(hourKey) {
    return parseWriteHourState(await readSetting(hourKey));
  },
  async write(hourKey, state) {
    await writeSetting(hourKey, JSON.stringify(state));
  },
  async prune(beforeKey) {
    await db.delete(appSettings).where(and(like(appSettings.key, `${WRITE_HOUR_PREFIX}%`), lt(appSettings.key, beforeKey)));
  },
};

/** The read state store, injectable so unit tests run without a database. */
export type ToolOutcomeStateStore = {
  read: (userId: string, family: ToolFamily) => Promise<ToolOutcomeState | null>;
  write: (userId: string, family: ToolFamily, state: ToolOutcomeState) => Promise<void>;
  clear: (userId: string, family: ToolFamily) => Promise<void>;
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
};

/** The write state store (+ the sweep's list), injectable for tests. */
export type WriteStateStore = {
  read: (userId: string, family: ToolFamily) => Promise<WriteState | null>;
  write: (userId: string, family: ToolFamily, state: WriteState) => Promise<void>;
  clear: (userId: string, family: ToolFamily) => Promise<void>;
  list: () => Promise<Array<{ userId: string; family: ToolFamily; state: WriteState }>>;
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
    const out: Array<{ userId: string; family: ToolFamily; state: WriteState }> = [];
    for (const r of rows) {
      const rest = r.key.slice(WRITE_STATE_PREFIX.length);
      const i = rest.lastIndexOf(":");
      const family = rest.slice(i + 1);
      const state = parseWriteState(r.value);
      if (i <= 0 || !state || !(TOOL_FAMILIES as readonly string[]).includes(family)) continue;
      out.push({ userId: rest.slice(0, i), family: family as ToolFamily, state });
    }
    return out;
  },
};

export type ToolOutcomeAlertDeps = {
  alert: (args: AlertArgs) => Promise<unknown>;
  state: ToolOutcomeStateStore;
  writeState: WriteStateStore;
  writeHour: WriteHourStore;
  now: () => number;
};

/** The production deps; tests swap fields in place. */
export const toolOutcomeDeps: ToolOutcomeAlertDeps = {
  alert: (args) => alertAdmins(args),
  state: dbToolOutcomeStateStore,
  writeState: dbWriteStateStore,
  writeHour: dbWriteHourStore,
  now: () => Date.now(),
};

// ── IO ─────────────────────────────────────────────────────────────────────

/** The per-process memo of the done paths: "r:"/"w:" + `${userId}:${family}` → when a done last found nothing announced. */
const okCheckedAt = new Map<string, number>();

/** Tests only: forget the done-path memo. */
export function resetToolOutcomeOkMemo(): void {
  okCheckedAt.clear();
}

/** The class of a thrown value, never its message (it may carry data). */
function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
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
  // Not sent (quiet hours, no channel, the ledger holding the slot): the state stays, the next event retries.
  if (decided.alert && !(await sendSafely(d, decided.alert))) return;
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
  const decided = decideWriteState(state, { type: "done" }, { userId, family }, now);
  if (decided.alert && !(await sendSafely(d, decided.alert))) return;
  if (decided.next === null) await safely("write state clear", () => d.writeState.clear(userId, family));
  okCheckedAt.set(memoKey, now);
}

/** A write not_known: count it, or on a TRANSITION alert (per account / collapse / muted) and announce. */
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
  const announce = () => safely("write state write", () => d.writeState.write(userId, family, next));
  if (!decided.transition) {
    await announce();
    return;
  }
  const hourKey = toolOutcomeWriteHourKey(now);
  let hour: WriteHourState | null;
  try {
    hour = await d.writeHour.read(hourKey);
  } catch (e) {
    // Fail-open: the per-account transition, no collapse.
    console.warn(`[tool-outcome] write hour read failed (${errorClass(e)})`);
    if (await sendSafely(d, decided.alert!)) await announce();
    return;
  }
  const collapse = decideWriteAlert(hour, args, now);
  if (collapse.alert) {
    // Not sent: neither the hour row nor the state change, the next write retries.
    if (!(await sendSafely(d, collapse.alert))) return;
    const nextHour = collapse.next!;
    if (hour === null) {
      const cutoff = toolOutcomeWriteHourKey(now - WRITE_HOUR_KEEP_MS);
      await safely("write hour prune", () => d.writeHour.prune(cutoff));
    }
    await safely("write hour write", () => d.writeHour.write(hourKey, nextHour));
  }
  // Sent per account, sent as the collapse, or muted by it: the incident is tracked.
  await announce();
}

/**
 * The monitor sweep (lib/monitoring.ts runMonitorTick, every 5 min): each
 * announced write incident gets its daily reminder or, after 3 quiet days,
 * its closing line. Never throws; returns the alerts sent.
 */
export async function sweepToolOutcomeWriteStates(d: ToolOutcomeAlertDeps = toolOutcomeDeps): Promise<number> {
  let sent = 0;
  try {
    const now = d.now();
    const rows = await d.writeState.list();
    for (const r of rows) {
      const decided = decideWriteState(r.state, { type: "tick" }, { userId: r.userId, family: r.family }, now);
      if (!decided.alert || !(await sendSafely(d, decided.alert))) continue;
      sent++;
      const next = decided.next;
      if (next === null) await safely("write state clear", () => d.writeState.clear(r.userId, r.family));
      else if (next) await safely("write state write", () => d.writeState.write(r.userId, r.family, next));
    }
  } catch (e) {
    console.warn(`[tool-outcome] write sweep failed (${errorClass(e)})`);
  }
  return sent;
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

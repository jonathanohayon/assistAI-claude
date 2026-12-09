// The STATE-BASED admin alert of a voice-agent tool that keeps failing on an
// account, per ACCOUNT × FAMILY. SERVER-ONLY.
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
// and the state machine ignores the event when family, access or outcome is
// "other"; an unknown kind is stored as "other" and still counts.
//
// THE RULES (decideToolOutcomeAlert, pure, at fixed instants in the tests):
//   - READS: 3 not_known (access read) strictly within 30 minutes → ONE
//     « failing » alert; fewer, or spread wider → nothing (the pending reads
//     are kept in the state).
//   - WRITES: the FIRST not_known (access write) → the « failing » alert at once.
//   - kind "repeat" (a blocked retry in the same call) counts for nothing:
//     its original not_known was already counted.
//   - Announced and still failing → nothing, except ONE « still failing »
//     reminder a day (REMINDER_AFTER_MS after the last alert / reminder).
//   - The first done after an announced failure → ONE « OK again », the state
//     cleared. A done without an announced failure → nothing.
// The lib/voice/choice-engine-alert.ts machine: one app_settings row per
// account × family, `tool_outcome_state:<userId>:<family>` (no migration);
// every send goes through the alert ledger (lib/alerts.ts, quiet hours); a
// send that doesn't go out leaves the state as it was (the next event
// retries); the done path reads the state at most once an hour per account ×
// family per process (OK_RECHECK_MS) unless this process saw a failure.
//
// OFF THE CALL PATH: /api/events fires onToolOutcome and forgets it
// (fireToolOutcomeAlert → lib/agent/fire-safely.ts): a throwing or hanging
// state read or alert never delays nor changes the intake's answer.
// FAIL-OPEN: a state read failure on a write → the « failing » alert on a 24 h
// ledger window; on a read or a done → nothing (nothing to count against).
// A state write failure is logged. Nothing here ever throws.
// The alerts name the family, read / write, the kind classes and the account
// id: never a message nor caller data.

import { eq } from "drizzle-orm";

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
/** How long a done that found no failure state skips the next state read. */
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

/** The alert ledger key of the « failing » alert: one per account × family. */
export function toolOutcomeFailedAlertKey(userId: string, family: ToolFamily): string {
  return `tool_outcome_failed:${userId}:${family}`;
}

/** The app_settings key holding one account × family state. */
export function toolOutcomeStateKey(userId: string, family: ToolFamily): string {
  return `tool_outcome_state:${userId}:${family}`;
}

export type PendingRead = { at: number; kind: ToolKind | null };

export type ToolOutcomeState = {
  /** Unannounced read failures, the newest READ_THRESHOLD - 1 within the window. */
  pendingReads: PendingRead[];
  /** When the announced failure started (epoch ms); null = nothing announced. */
  failingSince: number | null;
  /** The last « failing » alert or reminder that went out (epoch ms). */
  lastAlertAt: number | null;
  /** What was announced: a read threshold or a write. */
  access: ToolAccess | null;
  /** The kind classes named so far (bounded by the kind list). */
  kinds: ToolKind[];
};

const KIND_SET = new Set<string>([...TOOL_KINDS, "other"]);

/** A stored value that isn't a valid state counts as no state. */
export function parseToolOutcomeState(raw: string | null): ToolOutcomeState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
    const { pendingReads, failingSince, lastAlertAt, access, kinds } = v;
    if (!Array.isArray(pendingReads) || !Array.isArray(kinds)) return null;
    if (!(failingSince === null || num(failingSince)) || !(lastAlertAt === null || num(lastAlertAt))) return null;
    if ((failingSince === null) !== (lastAlertAt === null)) return null;
    if (!(access === null || access === "read" || access === "write")) return null;
    const reads: PendingRead[] = [];
    for (const p of pendingReads) {
      if (!p || typeof p !== "object" || !num((p as PendingRead).at)) return null;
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

function utcText(t: number): string {
  return `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function kindsText(kinds: ToolKind[]): string {
  return kinds.length ? kinds.join(", ") : "no kind given";
}

function addKind(kinds: ToolKind[], k: ToolKind | null | undefined): ToolKind[] {
  return k && !kinds.includes(k) ? [...kinds, k] : kinds;
}

/**
 * THE rules, pure: the state of one account × family, one sanitized event, a
 * fixed instant → the alert to send (if any) and the next state.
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
        key: `tool_outcome_recovered:${userId}:${family}:${new Date(now).toISOString().slice(0, 13)}`,
        subject: `Agent ${family} tool OK again`,
        body: `The voice agent's ${family} tool works again for account ${userId} (failing since ${utcText(state.failingSince!)}, OK again at ${utcText(now)}).`,
        dedupMs: HOUR_MS,
        severity: "info",
      },
      next: null,
    };
  }

  // not_known. A blocked retry: its original not_known was already counted.
  if (kind === "repeat") return {};

  if (announced) {
    if (now - state.lastAlertAt! < REMINDER_AFTER_MS) return {};
    const kinds = addKind(state.kinds, kind);
    return {
      alert: {
        key: `tool_outcome_failed_reminder:${userId}:${family}:${new Date(now).toISOString().slice(0, 10)}`,
        subject: `Agent ${family} tool still failing since ${utcText(state.failingSince!)}`,
        body: `Daily reminder: the voice agent's ${family} tool (${state.access ?? access}) still fails (${kindsText(kinds)}) for account ${userId}, since ${utcText(state.failingSince!)}.`,
        dedupMs: DAY_MS,
        severity: "warning",
      },
      next: { ...state, lastAlertAt: now, kinds },
    };
  }

  const failing = (since: number, acc: ToolAccess, kinds: ToolKind[], body: string): ToolOutcomeDecision => ({
    alert: { key: toolOutcomeFailedAlertKey(userId, family), subject: `Agent ${family} tool failing (${acc})`, body, dedupMs: HOUR_MS, severity: "warning" },
    next: { pendingReads: [], failingSince: since, lastAlertAt: now, access: acc, kinds },
  });

  if (access === "write") {
    const kinds = addKind([], kind);
    return failing(
      now,
      "write",
      kinds,
      `A ${family} write by the voice agent ended with an unknown outcome (${kindsText(kinds)}) for account ${userId}: the change may not have been saved. Check the account's ${family} connection.`,
    );
  }

  const window = (state?.pendingReads ?? []).filter((p) => p.at <= now && now - p.at < READ_WINDOW_MS);
  window.push({ at: now, kind: kind ?? null });
  if (window.length >= READ_THRESHOLD) {
    const kinds = window.reduce<ToolKind[]>((acc, p) => addKind(acc, p.kind), []);
    return failing(
      window[0].at,
      "read",
      kinds,
      `The voice agent's ${family} tool could not complete a read ${window.length} times within 30 minutes (${kindsText(kinds)}) for account ${userId}. Its calls may not get ${family} answers until this is fixed.`,
    );
  }
  return { next: { pendingReads: window, failingSince: null, lastAlertAt: null, access: null, kinds: [] } };
}

/** The state store, injectable so unit tests run without a database. */
export type ToolOutcomeStateStore = {
  read: (userId: string, family: ToolFamily) => Promise<ToolOutcomeState | null>;
  write: (userId: string, family: ToolFamily, state: ToolOutcomeState) => Promise<void>;
  clear: (userId: string, family: ToolFamily) => Promise<void>;
};

export const dbToolOutcomeStateStore: ToolOutcomeStateStore = {
  async read(userId, family) {
    const [row] = await db
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, toolOutcomeStateKey(userId, family)))
      .limit(1);
    return parseToolOutcomeState(row?.value ?? null);
  },
  async write(userId, family, state) {
    const value = JSON.stringify(state);
    await db
      .insert(appSettings)
      .values({ key: toolOutcomeStateKey(userId, family), value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  },
  async clear(userId, family) {
    await db.delete(appSettings).where(eq(appSettings.key, toolOutcomeStateKey(userId, family)));
  },
};

export type ToolOutcomeAlertDeps = {
  alert: (args: AlertArgs) => Promise<unknown>;
  state: ToolOutcomeStateStore;
  now: () => number;
};

/** The production deps; tests swap fields in place. */
export const toolOutcomeDeps: ToolOutcomeAlertDeps = {
  alert: (args) => alertAdmins(args),
  state: dbToolOutcomeStateStore,
  now: () => Date.now(),
};

/** The per-process memo of the done path: `${userId}:${family}` → when a done last found no announced failure. */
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

async function applySafely(d: ToolOutcomeAlertDeps, userId: string, family: ToolFamily, next: ToolOutcomeState | null): Promise<void> {
  try {
    if (next === null) await d.state.clear(userId, family);
    else await d.state.write(userId, family, next);
  } catch (e) {
    console.warn(`[tool-outcome] alert state write failed (${errorClass(e)})`);
  }
}

/** One sanitized tool_outcome event of `userId`: reads the state, decides, sends, stores. Never throws. */
export async function onToolOutcome(args: { userId: string; fields: ToolOutcomeFields }, d: ToolOutcomeAlertDeps = toolOutcomeDeps): Promise<void> {
  try {
    const { userId, fields } = args;
    const { family, access, outcome, kind } = fields;
    if (family === "other" || access === "other" || outcome === "other") return;
    if (outcome === "not_known" && kind === "repeat") return;
    const memoKey = `${userId}:${family}`;
    const now = d.now();
    if (outcome === "done") {
      const checked = okCheckedAt.get(memoKey);
      if (checked !== undefined && now - checked < OK_RECHECK_MS) return;
    } else {
      okCheckedAt.delete(memoKey);
    }

    let state: ToolOutcomeState | null;
    try {
      state = await d.state.read(userId, family);
    } catch (e) {
      console.warn(`[tool-outcome] alert state read failed (${errorClass(e)})`);
      if (outcome === "done") {
        okCheckedAt.set(memoKey, now);
        return;
      }
      // Fail-open: a write cannot wait for a count; a read has nothing to count against.
      if (access === "write") {
        const decided = decideToolOutcomeAlert(null, args, now);
        if (decided.alert) await sendSafely(d, { ...decided.alert, dedupMs: DAY_MS });
      }
      return;
    }

    const decided = decideToolOutcomeAlert(state, args, now);
    if (decided.alert) {
      // Not sent (quiet hours, no channel, the ledger holding the slot): the state stays, the next event retries.
      if (!(await sendSafely(d, decided.alert))) return;
    }
    if (decided.next !== undefined) await applySafely(d, userId, family, decided.next);
    // A done reaching here found no announced failure, or announced « OK again » and cleared it.
    if (outcome === "done") okCheckedAt.set(memoKey, now);
  } catch (e) {
    console.warn(`[tool-outcome] handler failed (${errorClass(e)})`);
  }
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

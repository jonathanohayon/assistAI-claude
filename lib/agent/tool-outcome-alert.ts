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
//   - WRITES (decideWriteAlert): EVERY not_known (access write) alerts at once,
//     severity "critical" (it ignores quiet hours, lib/monitoring-rules.ts
//     shouldDeliver), deduped per account × family per UTC hour by the ledger
//     key; an announced read failure never mutes it. GLOBAL COLLAPSE: once
//     write alerts went out for WRITE_COLLAPSE_ACCOUNTS distinct accounts in
//     one UTC hour, the next account's write sends ONE « unconfirmed writes on
//     several accounts: <count> » instead (the count at send time), then
//     nothing more for writes until the next hour. The hour's accounts live in
//     app_settings `tool_outcome_write_hour:<YYYY-MM-DDTHH>` = { alerted:
//     ["<userId>:<family>"], collapsedAt }. A sent per-account write alert also
//     announces the account × family state (for « OK again »); a collapsed one
//     does not.
//   - kind "repeat" (a blocked retry in the same call) counts for nothing:
//     its original not_known was already counted.
//   - Announced and still failing (reads) → nothing, except ONE « still
//     failing » reminder a day (REMINDER_AFTER_MS after the last alert /
//     reminder). Writes keep their hourly alert instead.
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
// FAIL-OPEN: the account state unreadable → a write still alerts (its path
// does not read it first); a read or a done → nothing (nothing to count
// against). The hour row unreadable → the per-account write alert (still one
// per account × family per hour by its ledger key), no collapse.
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

/** The ledger key of a per-account write alert: one per account × family per UTC hour. */
export function toolOutcomeWriteAlertKey(userId: string, family: ToolFamily, now: number): string {
  return `tool_outcome_write_failed:${userId}:${family}:${utcHour(now)}`;
}

/** The ledger key of the global write collapse alert: one per UTC hour. */
export function toolOutcomeWriteCollapseKey(now: number): string {
  return `tool_outcome_write_collapse:${utcHour(now)}`;
}

/** The app_settings key of one UTC hour's write alerts (the collapse counter). */
export function toolOutcomeWriteHourKey(now: number): string {
  return `tool_outcome_write_hour:${utcHour(now)}`;
}

function utcHour(t: number): string {
  return new Date(t).toISOString().slice(0, 13);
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

/** Distinct accounts with a write alert in one UTC hour before the collapse. */
export const WRITE_COLLAPSE_ACCOUNTS = 3;

/** One UTC hour of write alerts: who got one ("<userId>:<family>"), and when the collapse went out. */
export type WriteHourState = { alerted: string[]; collapsedAt: number | null };

/** A stored value that isn't a valid hour row counts as an empty hour. */
export function parseWriteHourState(raw: string | null): WriteHourState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object" || !Array.isArray(v.alerted)) return null;
    const c = v.collapsedAt;
    if (!(c === null || (typeof c === "number" && Number.isFinite(c)))) return null;
    return { alerted: v.alerted.filter((x): x is string => typeof x === "string"), collapsedAt: c as number | null };
  } catch {
    return null;
  }
}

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

  // A write's alert is decideWriteAlert's; here only the account state it
  // announces once that alert went out (pending reads dropped).
  if (access === "write") {
    return { next: { pendingReads: [], failingSince: now, lastAlertAt: now, access: "write", kinds: addKind([], kind) } };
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

/** The per-account write alert (critical: it ignores quiet hours). */
export function writeAlertArgs(userId: string, family: ToolFamily, kind: ToolKind | undefined, now: number): AlertArgs {
  return {
    key: toolOutcomeWriteAlertKey(userId, family, now),
    subject: `Agent ${family} tool failing (write)`,
    body: `A ${family} write by the voice agent ended with an unknown outcome (${kindsText(addKind([], kind))}) for account ${userId}: the change may not have been saved. Check the account's ${family} connection.`,
    dedupMs: HOUR_MS,
    severity: "critical",
  };
}

/**
 * The write rules, pure: the hour row, one sanitized write not_known, a fixed
 * instant → the alert (per account, or the collapse), the next hour row (to
 * store once the alert went out), and whether it was a per-account alert.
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
    return { alert: writeAlertArgs(userId, family, kind, now), next, perAccount: true };
  }
  const all = [...accounts, userId];
  const families = [...new Set(next.alerted.map((a) => a.slice(a.lastIndexOf(":") + 1)))];
  return {
    alert: {
      key: toolOutcomeWriteCollapseKey(now),
      subject: `Unconfirmed writes on several accounts: ${all.length}`,
      body: `In the UTC hour ${utcHour(now)}:00, agent writes ended with an unknown outcome on ${all.length} accounts (${all.join(", ")}; families: ${families.join(", ")}). A shared cause is likely. No further per-account write alert goes out until the next hour.`,
      dedupMs: HOUR_MS,
      severity: "critical",
    },
    next: { ...next, collapsedAt: now },
    perAccount: false,
  };
}

/** The hour rows of the write collapse, injectable for tests. */
export type WriteHourStore = {
  read: (hourKey: string) => Promise<WriteHourState | null>;
  write: (hourKey: string, state: WriteHourState) => Promise<void>;
};

export const dbWriteHourStore: WriteHourStore = {
  async read(hourKey) {
    const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, hourKey)).limit(1);
    return parseWriteHourState(row?.value ?? null);
  },
  async write(hourKey, state) {
    const value = JSON.stringify(state);
    await db
      .insert(appSettings)
      .values({ key: hourKey, value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  },
};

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
  writeHour: WriteHourStore;
  now: () => number;
};

/** The production deps; tests swap fields in place. */
export const toolOutcomeDeps: ToolOutcomeAlertDeps = {
  alert: (args) => alertAdmins(args),
  state: dbToolOutcomeStateStore,
  writeHour: dbWriteHourStore,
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

    if (outcome === "not_known" && access === "write") {
      await onWriteFailed({ userId, fields }, family, d, now);
      return;
    }

    let state: ToolOutcomeState | null;
    try {
      state = await d.state.read(userId, family);
    } catch (e) {
      // Fail-open: a read has nothing to count against; a done nothing to recover.
      console.warn(`[tool-outcome] alert state read failed (${errorClass(e)})`);
      if (outcome === "done") okCheckedAt.set(memoKey, now);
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

/** A write not_known: the hourly alert or the collapse, then the account state it announces. */
async function onWriteFailed(args: { userId: string; fields: ToolOutcomeFields }, family: ToolFamily, d: ToolOutcomeAlertDeps, now: number): Promise<void> {
  const hourKey = toolOutcomeWriteHourKey(now);
  let perAccount: boolean;
  let hour: WriteHourState | null = null;
  let hourReadable = true;
  try {
    hour = await d.writeHour.read(hourKey);
  } catch (e) {
    console.warn(`[tool-outcome] write hour read failed (${errorClass(e)})`);
    hourReadable = false;
  }
  if (!hourReadable) {
    // Fail-open: the per-account alert, one per account × family per hour by its ledger key.
    perAccount = await sendSafely(d, writeAlertArgs(args.userId, family, args.fields.kind, now));
  } else {
    const decided = decideWriteAlert(hour, args, now);
    if (!decided.alert) return;
    // Not sent: the hour row stays, the next write retries.
    if (!(await sendSafely(d, decided.alert))) return;
    if (decided.next) {
      try {
        await d.writeHour.write(hourKey, decided.next);
      } catch (e) {
        console.warn(`[tool-outcome] write hour write failed (${errorClass(e)})`);
      }
    }
    perAccount = decided.perAccount;
  }
  if (!perAccount) return;
  let state: ToolOutcomeState | null;
  try {
    state = await d.state.read(args.userId, family);
  } catch (e) {
    console.warn(`[tool-outcome] alert state read failed (${errorClass(e)})`);
    return;
  }
  const next = decideToolOutcomeAlert(state, args, now).next;
  if (next !== undefined) await applySafely(d, args.userId, family, next);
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

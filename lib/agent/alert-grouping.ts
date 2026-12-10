// THE PRINCIPLE of the per-account admin alerts (SERVER-ONLY):
//
//   Every path that can send a message is collapsed across accounts in BOTH
//   directions (into failure, out of it, and the held ones released after
//   quiet hours); a new alert kind added later must name its collapse or say
//   why it needs none.
//
// SCOPE: the per-account kinds of lib/agent/tool-outcome-alert.ts and
// lib/agent/call-end-alert.ts, listed below. Other per-account alert modules
// that predate this rule (e.g. lib/voice/choice-engine-alert.ts) are not
// grouped yet: each must be brought under it or say why it needs none.
//
// THE PATHS and their collapse (one helper for all: runCollapsed below):
//   into failure
//     tool-outcome READ transition   kind "tool_outcome_read"      (lib/agent/tool-outcome-alert.ts)
//     tool-outcome WRITE transition  kind "tool_outcome_write"
//     call-end transition            kind "call_end"               (lib/agent/call-end-alert.ts)
//     call-end escalation            kind "call_end_escalated"
//   out of failure
//     tool-outcome READ « OK again »  kind "tool_outcome_read_recovered"
//     tool-outcome WRITE « OK again » kind "tool_outcome_write_recovered"
//     call-end « delivered again »    kind "call_end_recovered"
//   held by quiet hours: a warning / info transition or recovery that did not
//     go out leaves its state as it was, so it is decided again by the next
//     event after 07:00 and goes through the SAME collapse (the 07:00 burst).
//   daily: every reminder and every 3-day close of every kind → ONE combined
//     message a day (lib/agent/daily-reminders.ts), never one per account.
//   no collapse needed: the fail-open alerts sent when a state row cannot be
//     read (a 24 h ledger window per account) need the database that also
//     holds the alert ledger (lib/alert-ledger.ts): when it is down, those
//     sends do not go out at all.
//
// THE COLLAPSE (decideCollapse, pure): per kind and per UTC hour, counted per
// ACCOUNT (never account × family):
//   - the first COLLAPSE_ACCOUNTS accounts each get their own alert;
//   - the next account → ONE « on N accounts » alert listing every account
//     of the hour with its families (truncated past LIST_MAX lines with
//     « …and N more »); further accounts that hour are muted;
//   - an account already alerted this hour (another family): FOLDED into
//     that account's message (no second message; its family is recorded and
//     named in the hour's collapse message if one comes, and in the daily
//     combined message while it is still open);
//   - the same account and family twice in one hour → muted;
//   - THE PER-ACCOUNT INCIDENT (tool-outcome transitions, any hour): an
//     account already announced as failing for a kind (another family's
//     state still failing) gets NO new transition message for another family
//     of that kind ("joined"): the family joins the account's incident (it
//     shows in the account's daily reminder line). OUT of failure, the same
//     unit: a family recovering while another still fails just leaves the
//     incident (no message; the reminder line shrinks); ONE « OK again » per
//     account incident when it FULLY clears, listing its families, since when
//     and its counts (lib/agent/tool-outcome-alert.ts recoverFamily).
//   - HELD RECOVERIES: an incident's « OK again » that cannot go out (quiet
//     hours, a failed send) leaves its evidence on the states (recoveredAt):
//     never listed as failing again; the monitor tick releases the message
//     through the same recovery collapse, then clears them. A failure
//     starting a new incident drops the held message.
// A muted / folded / collapsed message still lets the caller apply its state
// change (the incident is tracked: reminders and recoveries work). A message
// that does not go out changes neither the hour row nor the state: the next
// event retries. The hour rows: app_settings `<kind>_hour:<YYYY-MM-DDTHH>` =
// { alerted: [account], details: { account: [family] }, collapsedAt }; writing
// a NEW hour row prunes that kind's rows older than 7 days (fail-open).
// FAIL-OPEN: the hour row unreadable → the per-account alert, no collapse.

import { and, eq, like, lt } from "drizzle-orm";

import type { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";

export type AlertArgs = Parameters<typeof alertAdmins>[0];

const HOUR_MS = 3_600_000;
/** Distinct accounts alerted one by one in one UTC hour, per kind, before the collapse. */
export const COLLAPSE_ACCOUNTS = 3;
/** The longest list in any grouped message: then « …and N more ». */
export const LIST_MAX = 20;
/** Collapse hour rows older than this are pruned. */
export const COLLAPSE_HOUR_KEEP_MS = 7 * 24 * HOUR_MS;
/**
 * A reminder that becomes due within this window rides the daily combined
 * message going out now (it never triggers one): one message a day would
 * otherwise push it a whole day later (an incident announced at 07:05 would
 * miss the next morning's 07:00 message).
 */
export const DIGEST_EARLY_MS = HOUR_MS;

/** A daily reminder's timing, pure: "due" at `afterMs` past the last alert, "early" within DIGEST_EARLY_MS of it. */
export function reminderTiming(lastAlertAt: number, afterMs: number, now: number): "due" | "early" | null {
  const elapsed = now - lastAlertAt;
  if (elapsed >= afterMs) return "due";
  return elapsed >= afterMs - DIGEST_EARLY_MS ? "early" : null;
}

export const COLLAPSE_KINDS = [
  "tool_outcome_read",
  "tool_outcome_write",
  "tool_outcome_read_recovered",
  "tool_outcome_write_recovered",
  "call_end",
  "call_end_escalated",
  "call_end_recovered",
] as const;
export type CollapseKind = (typeof COLLAPSE_KINDS)[number];

export function utcHour(t: number): string {
  return new Date(t).toISOString().slice(0, 13);
}

/** The app_settings key of one kind's UTC hour (the collapse counter). */
export function collapseHourKey(kind: CollapseKind, now: number): string {
  return `${kind}_hour:${utcHour(now)}`;
}

/** The ledger key of one kind's collapse alert: one per UTC hour. */
export function collapseAlertKey(kind: CollapseKind, now: number): string {
  return `${kind}_collapse:${utcHour(now)}`;
}

/** `lines`, at most `max` of them, then « …and N more » (never a silent cut). */
export function truncateLines(lines: string[], max: number = LIST_MAX): string[] {
  if (lines.length <= max) return lines;
  return [...lines.slice(0, max), `…and ${lines.length - max} more`];
}

// ── The hour row ───────────────────────────────────────────────────────────

/** One kind's UTC hour: the accounts alerted (or collapsed), their families, when the collapse went out. */
export type CollapseHour = { alerted: string[]; details: Record<string, string[]>; collapsedAt: number | null };

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** A stored value that isn't a valid hour row counts as an empty hour. */
export function parseCollapseHour(raw: string | null): CollapseHour | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object" || !Array.isArray(v.alerted)) return null;
    const c = v.collapsedAt;
    if (!(c === null || isNum(c))) return null;
    const details: Record<string, string[]> = {};
    if (v.details && typeof v.details === "object" && !Array.isArray(v.details)) {
      for (const [k, list] of Object.entries(v.details as Record<string, unknown>)) {
        if (Array.isArray(list)) details[k] = list.filter((x): x is string => typeof x === "string");
      }
    }
    return { alerted: v.alerted.filter((x): x is string => typeof x === "string"), details, collapsedAt: c as number | null };
  } catch {
    return null;
  }
}

export type CollapseOutcome = "single" | "collapse" | "folded" | "muted";

/**
 * THE collapse, pure, for every kind: the hour row, one account's message (its
 * family, if any), a fixed instant → the alert to send (none = muted / folded),
 * the next hour row (to store once the alert went out; for "folded", at once).
 */
export function decideCollapse(
  hour: CollapseHour | null,
  /** joined: the account already has an announced incident of this kind (another family): never a message. */
  ev: { account: string; detail?: string; joined?: boolean },
  build: { single: () => AlertArgs; collapse: (lines: string[], accounts: number) => AlertArgs },
  now: number,
): { alert?: AlertArgs; next?: CollapseHour; outcome: CollapseOutcome } {
  const h = hour ?? { alerted: [], details: {}, collapsedAt: null };
  const { account, detail } = ev;
  if (h.collapsedAt !== null) return { outcome: "muted" };
  const known = h.details[account] ?? [];
  const withDetail = (row: CollapseHour): CollapseHour =>
    detail === undefined || known.includes(detail) ? row : { ...row, details: { ...row.details, [account]: [...known, detail] } };
  if (ev.joined) {
    // Recorded for this hour's list when the account is in it; never sent, never counted.
    return h.alerted.includes(account) && detail !== undefined && !known.includes(detail) ? { next: withDetail(h), outcome: "folded" } : { outcome: "muted" };
  }
  if (h.alerted.includes(account)) {
    if (detail === undefined || known.includes(detail)) return { outcome: "muted" };
    return { next: withDetail(h), outcome: "folded" };
  }
  const next = withDetail({ ...h, alerted: [...h.alerted, account] });
  if (h.alerted.length < COLLAPSE_ACCOUNTS) return { alert: build.single(), next, outcome: "single" };
  const lines = next.alerted.map((a) => (next.details[a]?.length ? `${a} (${next.details[a].join(", ")})` : a));
  return { alert: build.collapse(truncateLines(lines), next.alerted.length), next: { ...next, collapsedAt: now }, outcome: "collapse" };
}

// ── The store ──────────────────────────────────────────────────────────────

/** The hour rows of every kind, injectable for tests. */
export type CollapseHourStore = {
  read: (hourKey: string) => Promise<CollapseHour | null>;
  write: (hourKey: string, state: CollapseHour) => Promise<void>;
  /** Deletes the rows of `beforeKey`'s kind whose key sorts before it. */
  prune: (beforeKey: string) => Promise<void>;
};

export const dbCollapseHourStore: CollapseHourStore = {
  async read(hourKey) {
    const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, hourKey)).limit(1);
    return parseCollapseHour(row?.value ?? null);
  },
  async write(hourKey, state) {
    const value = JSON.stringify(state);
    await db
      .insert(appSettings)
      .values({ key: hourKey, value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  },
  async prune(beforeKey) {
    const prefix = beforeKey.slice(0, beforeKey.lastIndexOf(":") + 1);
    await db.delete(appSettings).where(and(like(appSettings.key, `${prefix}%`), lt(appSettings.key, beforeKey)));
  },
};

// ── The IO, shared by every kind ───────────────────────────────────────────

/** The class of a thrown value, never its message (it may carry data). */
export function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
}

/**
 * Sends one account's message of `kind` through the collapse. Returns true
 * when the caller may apply its state change (sent per account, sent as the
 * collapse, folded or muted), false when nothing went out and nothing may
 * move (the next event retries). Never throws.
 */
export async function runCollapsed(args: {
  kind: CollapseKind;
  account: string;
  detail?: string;
  /** The account already has an announced incident of this kind: recorded, never sent (decideCollapse). */
  joined?: boolean;
  single: AlertArgs;
  collapse: (lines: string[], accounts: number) => AlertArgs;
  hour: CollapseHourStore;
  send: (a: AlertArgs) => Promise<boolean>;
  now: number;
  tag: string;
}): Promise<boolean> {
  const { kind, now, tag } = args;
  const warn = (what: string, e: unknown) => console.warn(`[${tag}] ${what} failed (${errorClass(e)})`);
  try {
    const hourKey = collapseHourKey(kind, now);
    let hour: CollapseHour | null;
    try {
      hour = await args.hour.read(hourKey);
    } catch (e) {
      // Fail-open: the per-account message, no collapse (a joined family: nothing to send).
      warn(`${kind} hour read`, e);
      return args.joined ? true : await args.send(args.single);
    }
    const decided = decideCollapse(hour, { account: args.account, detail: args.detail, joined: args.joined }, { single: () => args.single, collapse: args.collapse }, now);
    if (decided.alert && !(await args.send(decided.alert))) return false;
    if (decided.next) {
      const nextHour = decided.next;
      if (hour === null) {
        const cutoff = collapseHourKey(kind, now - COLLAPSE_HOUR_KEEP_MS);
        try {
          await args.hour.prune(cutoff);
        } catch (e) {
          warn(`${kind} hour prune`, e);
        }
      }
      try {
        await args.hour.write(hourKey, nextHour);
      } catch (e) {
        warn(`${kind} hour write`, e);
      }
    }
    return true;
  } catch (e) {
    warn(`${kind} collapse`, e);
    return false;
  }
}

// ── The daily combined message: what each kind hands it ───────────────────

/** The sections of the daily combined message (lib/agent/daily-reminders.ts), in order. */
export const DIGEST_SECTIONS = ["tool_outcome_read", "tool_outcome_write", "call_end", "closed"] as const;
export type DigestSection = (typeof DIGEST_SECTIONS)[number];

/**
 * One account × family reminder or close that is DUE (decided by its kind's
 * state machine): its line part, its severity, and the state change to apply
 * ONLY once the combined message went out.
 */
export type DueItem = {
  section: DigestSection;
  account: string;
  text: string;
  severity: "critical" | "warning" | "info";
  /** Not due yet, within DIGEST_EARLY_MS: rides a message, never triggers one. */
  early?: boolean;
  commit: () => Promise<void>;
};

// The REVERSE check of the daily reconciliation (orphan phone rows, VP 09/12),
// SERVER-ONLY: the phone_numbers rows whose number the provider NO LONGER
// lists. Such a row routes calls to a number we don't hold (a stale row can
// make an agent fall back silently to another account). READ-ONLY: this
// module never deletes a row (a future admin action, designed only if the
// count is ever non-zero).
//
// Counted: every phone_numbers row (reception onboarding numbers, admin-mapped
// ones, connector numbers once attached: they all live there) whose SID and
// E.164 are BOTH absent from the provider's list and from
// PROVIDER_NUMBERS_RECONCILE_IGNORE. Not counted: a dry mock number
// (CONNECTOR_NUMBERS=dry: +1555…, no SID), which no provider ever holds.
//
// The list must be the provider's FULL list: lib/twilio-numbers.ts
// listIncomingNumbers follows every page and THROWS on any failed, timed-out,
// unreadable or malformed page (and past its page ceiling), so a list that
// reaches this module is complete. When the list fails, the check REPORTS
// NOTHING for that run (lib/connectors/number-reconcile.ts): an event
// "stale check skipped: <reason>", the state kept, never a count built on a
// partial list.
//
// THE ALERT IS STATE-BASED (the 24-hour rule, VP 09/12). One app_settings row,
// `provider_numbers_stale_state` (the provider_refused_state pattern, no
// migration), holds what was last ANNOUNCED:
//   - the stale set first becomes non-empty, or changes → ONE alert;
//   - unchanged and non-empty → nothing, except ONE reminder once a day
//     (REMINDER_AFTER_MS after the last alert or reminder);
//   - back to empty → ONE « back to zero »;
//   - a skipped run → no alert, the announced state kept (only the last-run
//     fields move, for the admin view).
// A send that doesn't go out (quiet hours, every channel failing) leaves the
// announced state as it was: the next run tries again. Each send also goes
// through the alert ledger (lib/alerts.ts), so two concurrent runs can't
// double it. The alert is admin-only and names the numbers and the owning
// account id, nothing else (no name, no e-mail).
//
// THE BLIND SPOT (VP 09/12): a check that keeps being skipped would hide
// stale rows for ever. The same row counts CONSECUTIVE skipped runs (the cron
// is daily: one run = one day):
//   - the BLIND_AFTER_SKIPS-th consecutive skip → ONE admin warning « stale
//     check not run for 3 days: <last reason> »;
//   - still skipping → nothing, except ONE reminder once a day;
//   - the first run that completes → ONE recovery, the counter reset.
// Same pattern: ledger, a send that didn't go out retried on the next run.

import { eq } from "drizzle-orm";

import type { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { appSettings, phoneNumbers } from "@/lib/db/schema";
import { isDryNumber } from "@/lib/phone/dry-provider";
import type { OwnedNumber } from "@/lib/phone/provider";

export const STALE_STATE_KEY = "provider_numbers_stale_state";

const HOUR_MS = 3_600_000;
/** A day, less a margin for the daily cron's start jitter (the daily run (06:00 UTC)). */
export const REMINDER_AFTER_MS = 24 * HOUR_MS - 30 * 60_000;
/** Consecutive skipped runs (daily cron: days) before the blind-spot warning. */
export const BLIND_AFTER_SKIPS = 3;

export type PhoneRow = { e164: string; sid: string; userId: string };
export type StaleNumber = { e164: string; accountId: string };

export type StaleState = {
  /** The last run (epoch ms), checked or skipped. */
  lastRunAt: number;
  /** false: the last run skipped the check (the admin view then shows no number). */
  lastRunChecked: boolean;
  /** Why the last run skipped it (a short code), null when it checked. */
  skipReason: string | null;
  /** The stale count of the last CHECKED run, null before the first. */
  count: number | null;
  /** The stale numbers last ANNOUNCED (sorted E.164); [] = none / back to zero announced. */
  announced: string[];
  /** When the announced set first became non-empty (epoch ms), null when empty. */
  since: number | null;
  /** The last change alert or reminder (epoch ms), null when nothing is announced. */
  lastAlertAt: number | null;
  /** Consecutive skipped runs (0 after a run that checked). */
  consecutiveSkips: number;
  /** The blind-spot warning (or its reminder) went out (epoch ms), null when none is announced. */
  blindAlertAt: number | null;
};

/** Every phone_numbers row (read-only). */
export async function readPhoneRows(): Promise<PhoneRow[]> {
  return db.select({ e164: phoneNumbers.phoneNumber, sid: phoneNumbers.twilioSid, userId: phoneNumbers.userId }).from(phoneNumbers);
}

/** The rows whose SID and E.164 the provider no longer lists (and that aren't ignored, nor dry mocks). Sorted by E.164. */
export function findStaleRows(rows: PhoneRow[], listed: OwnedNumber[], ignore: Set<string>): StaleNumber[] {
  const held = new Set<string>();
  for (const n of listed) {
    if (n.sid) held.add(n.sid);
    if (n.phoneNumber) held.add(n.phoneNumber);
  }
  return rows
    .filter((r) => !(r.sid === "" && isDryNumber(r.e164)))
    .filter((r) => !(held.has(r.e164) || (r.sid && held.has(r.sid)) || ignore.has(r.e164) || (r.sid && ignore.has(r.sid))))
    .map((r) => ({ e164: r.e164, accountId: r.userId }))
    .sort((a, b) => (a.e164 < b.e164 ? -1 : a.e164 > b.e164 ? 1 : 0));
}

export type StaleDecision = "changed" | "reminder" | "cleared" | null;

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** What this checked run announces, from the state BEFORE it. Pure. */
export function decideStaleAlert(prev: StaleState | null, stale: StaleNumber[], now: number): StaleDecision {
  const announced = prev?.announced ?? [];
  const current = stale.map((s) => s.e164);
  if (!sameSet(current, announced)) return current.length ? "changed" : "cleared";
  if (!current.length) return null;
  const last = prev?.lastAlertAt ?? null;
  return last === null || now - last >= REMINDER_AFTER_MS ? "reminder" : null;
}

function utcText(t: number): string {
  return `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

const hourKey = (now: number) => new Date(now).toISOString().slice(0, 13);

/** The admin alert for a decision. Names the numbers and the owning account id only. */
export function staleAlert(kind: Exclude<StaleDecision, null>, stale: StaleNumber[], prev: StaleState | null, now: number): Parameters<typeof alertAdmins>[0] {
  const lines = stale.map((s) => `- ${s.e164} | account ${s.accountId}`);
  const advice = "Read-only check: nothing was deleted. The row may route calls to a number we no longer hold. If the number is held on purpose elsewhere, list it in PROVIDER_NUMBERS_RECONCILE_IGNORE (E.164 or SID, comma-separated).";
  if (kind === "cleared") {
    return {
      key: `provider_numbers_stale_cleared:${hourKey(now)}`,
      subject: "Phone rows the provider no longer lists: back to zero",
      body: [
        `Every phone_numbers row is listed by the provider again (${prev?.announced.length ?? 0} before).`,
        ...(prev?.since ? [`It had started: ${utcText(prev.since)}.`] : []),
      ].join("\n"),
      dedupMs: HOUR_MS,
      severity: "info",
    };
  }
  if (kind === "reminder") {
    return {
      key: `provider_numbers_stale_reminder:${hourKey(now)}`,
      subject: `Phone rows the provider no longer lists: still ${stale.length}`,
      body: [
        `Daily reminder: ${stale.length} phone_numbers row(s) recorded on our side that the provider no longer lists${prev?.since ? `, since ${utcText(prev.since)}` : ""}:`,
        ...lines,
        advice,
      ].join("\n"),
      dedupMs: HOUR_MS,
      severity: "warning",
    };
  }
  return {
    key: `provider_numbers_stale:${hourKey(now)}:${stale.length}`,
    subject: `Phone rows the provider no longer lists: ${stale.length}`,
    body: [
      `${stale.length} phone_numbers row(s) recorded on our side that the provider no longer lists${prev?.announced.length ? ` (was ${prev.announced.length})` : ""}:`,
      ...lines,
      advice,
    ].join("\n"),
    dedupMs: HOUR_MS,
    severity: "warning",
  };
}

/** The state after a CHECKED run, given whether its alert went out. Pure. */
export function nextCheckedState(prev: StaleState | null, stale: StaleNumber[], decision: StaleDecision, sent: boolean, now: number): StaleState {
  const base: StaleState = {
    lastRunAt: now,
    lastRunChecked: true,
    skipReason: null,
    count: stale.length,
    announced: prev?.announced ?? [],
    since: prev?.since ?? null,
    lastAlertAt: prev?.lastAlertAt ?? null,
    consecutiveSkips: 0,
    blindAlertAt: prev?.blindAlertAt ?? null,
  };
  // Not sent (quiet hours, channels down): the announced state stays, the next run retries.
  if (!decision || !sent) return base;
  if (decision === "cleared") return { ...base, announced: [], since: null, lastAlertAt: null };
  if (decision === "reminder") return { ...base, lastAlertAt: now };
  return { ...base, announced: stale.map((s) => s.e164), since: base.announced.length ? base.since : now, lastAlertAt: now };
}

/** The state after a SKIPPED run: the announced part kept, only the last-run fields move. Pure. */
export function nextSkippedState(prev: StaleState | null, reason: string, now: number): StaleState {
  return {
    lastRunAt: now,
    lastRunChecked: false,
    skipReason: reason,
    count: prev?.count ?? null,
    announced: prev?.announced ?? [],
    since: prev?.since ?? null,
    lastAlertAt: prev?.lastAlertAt ?? null,
    consecutiveSkips: (prev?.consecutiveSkips ?? 0) + 1,
    blindAlertAt: prev?.blindAlertAt ?? null,
  };
}

export type BlindDecision = "blind" | "blind_reminder" | "blind_recovered" | null;

/**
 * The blind-spot alert due, from the state AFTER this run's update (counter
 * already moved). Pure. A completed run (consecutiveSkips 0) with a warning
 * announced → the recovery; a skip → the warning at the threshold (if none
 * is announced), else the daily reminder.
 */
export function decideBlindAlert(state: StaleState, now: number): BlindDecision {
  if (state.consecutiveSkips === 0) return state.blindAlertAt !== null ? "blind_recovered" : null;
  if (state.consecutiveSkips < BLIND_AFTER_SKIPS) return null;
  if (state.blindAlertAt === null) return "blind";
  return now - state.blindAlertAt >= REMINDER_AFTER_MS ? "blind_reminder" : null;
}

/** The blind-spot alert (admin-only, English like the other admin alerts). No number, no account. */
export function blindAlert(kind: Exclude<BlindDecision, null>, state: StaleState, now: number): Parameters<typeof alertAdmins>[0] {
  const reason = state.skipReason ?? "unknown";
  if (kind === "blind_recovered") {
    return {
      key: `provider_numbers_stale_blind_recovered:${hourKey(now)}`,
      subject: "stale check run again",
      body: "The reverse check of the phone rows (rows the provider no longer lists) completed again; its count is current.",
      dedupMs: HOUR_MS,
      severity: "info",
    };
  }
  const days = state.consecutiveSkips;
  return {
    key: `provider_numbers_stale_${kind}:${hourKey(now)}`,
    subject: kind === "blind" ? `stale check not run for ${days} days: ${reason}` : `stale check still not run (${days} consecutive skipped runs): ${reason}`,
    body: [
      `The reverse check of the phone rows (rows the provider no longer lists) was skipped on the last ${days} runs in a row (the cron runs daily). Last reason: ${reason}.`,
      "Until it runs, a phone row whose number the provider dropped is not detected. See the provider_numbers_stale_check_skipped events.",
    ].join("\n"),
    dedupMs: HOUR_MS,
    severity: "warning",
  };
}

/** The state after a blind-spot send attempt. Unsent → unchanged (retried next run). Pure. */
export function afterBlindAlert(state: StaleState, kind: BlindDecision, sent: boolean, now: number): StaleState {
  if (!kind || !sent) return state;
  return { ...state, blindAlertAt: kind === "blind_recovered" ? null : now };
}

/** A stored value that isn't a valid state counts as no state. */
export function parseStaleState(raw: string | null): StaleState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
    if (!num(v.lastRunAt) || typeof v.lastRunChecked !== "boolean") return null;
    if (!Array.isArray(v.announced) || !v.announced.every((x) => typeof x === "string")) return null;
    return {
      lastRunAt: v.lastRunAt as number,
      lastRunChecked: v.lastRunChecked,
      skipReason: typeof v.skipReason === "string" ? v.skipReason : null,
      count: num(v.count) ? (v.count as number) : null,
      announced: v.announced as string[],
      since: num(v.since) ? (v.since as number) : null,
      lastAlertAt: num(v.lastAlertAt) ? (v.lastAlertAt as number) : null,
      consecutiveSkips: num(v.consecutiveSkips) ? (v.consecutiveSkips as number) : 0,
      blindAlertAt: num(v.blindAlertAt) ? (v.blindAlertAt as number) : null,
    };
  } catch {
    return null;
  }
}

/** The state store, injectable so unit tests run without a database. */
export type StaleStateStore = {
  read: () => Promise<StaleState | null>;
  write: (state: StaleState) => Promise<void>;
};

export const dbStaleStore: StaleStateStore = {
  async read() {
    const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, STALE_STATE_KEY)).limit(1);
    return parseStaleState(row?.value ?? null);
  },
  async write(state) {
    const value = JSON.stringify(state);
    await db
      .insert(appSettings)
      .values({ key: STALE_STATE_KEY, value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  },
};

/**
 * What the admin counts view shows for the reverse check (its 5th count):
 * the count of the last run, or « not checked » when that run SKIPPED the
 * check (never the stale count of an older run shown as current), or nothing
 * before the first run. Pure.
 */
export type StaleCountView = { kind: "count"; n: number } | { kind: "not_checked" } | null;

/** The admin counts view's fifth value: the count, or null when the last run did not check (or none ran). Read-only. */
export async function staleNumbersForAdmin(store: StaleStateStore = dbStaleStore): Promise<number | null> {
  const view = staleCountView(await store.read());
  return view?.kind === "count" ? view.n : null;
}

export function staleCountView(state: StaleState | null): StaleCountView {
  if (!state) return null;
  if (!state.lastRunChecked || state.count === null) return { kind: "not_checked" };
  return { kind: "count", n: state.count };
}

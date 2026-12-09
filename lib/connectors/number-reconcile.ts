// The DAILY RECONCILIATION of the provider's numbers (VP 04/12), SERVER-ONLY.
// It closes the whole class of "a number billed that we don't know about"
// (a purchase whose answer was lost before the claim row could say so, a
// number deleted from our DB without a provider call, a number bought by
// hand in the console…): it LISTS the numbers the Twilio account holds
// (READ-ONLY: never a buy, never a release in this job) and raises ONE admin
// alert a day LISTING every number we don't know in full (unknownNumbersAlert).
//
// "Known" = its SID or its E.164 is on:
//   - a phone_numbers row (reception onboarding numbers, admin-mapped ones,
//     connector numbers once attached);
//   - a connector_number_claims row still holding it: pending, unknown,
//     active, releasing, or failed with a SID whose release is not confirmed
//     (each of those is already watched by the hourly cleanup);
//   - PROVIDER_NUMBERS_RECONCILE_IGNORE: a comma-separated list of E.164
//     numbers and/or SIDs held on purpose outside the app (e.g. a test line).
// A number of a RELEASED claim still listed at the provider IS unknown (it
// should be gone): alerted.
//
// THE REVERSE CHECK (orphan phone rows, VP 09/12; lib/connectors/stale-numbers.ts):
// on the same list, the phone_numbers rows whose number the provider NO LONGER
// lists → a `stale` count, the admin event provider_numbers_stale_checked and
// a STATE-BASED admin alert (on a change, one daily reminder, one « back to
// zero »). READ-ONLY: never a deletion. The list is complete or it throws
// (lib/twilio-numbers.ts listIncomingNumbers): when it fails, or the provider
// isn't the real one, or the rows can't be read, the check reports NOTHING
// for that run (event provider_numbers_stale_check_skipped « stale check
// skipped: <reason> », `stale: null`, the alert state kept). After 3
// consecutive skipped runs, ONE blind-spot warning (then a daily reminder,
// then one recovery when a run completes): stale-numbers.ts.
//
// Hooked to the daily-digest cron (app/api/cron/daily-digest, the daily run (06:00 UTC)),
// fail-open: a failing list never fails the digest (logged + returned).
// The provider is reached lazily (lib/connectors/numbers-provider.ts): no
// static path to a Twilio client.

import { sql } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { connectorNumberClaims, phoneNumbers } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

import type { OwnedNumber } from "@/lib/phone/provider";

import { failedUnreleasedSql } from "./number-claims";
import { israelDay } from "./number-cap";
import { numberProvider } from "./numbers-provider";
import {
  dbStaleStore,
  decideStaleAlert,
  findStaleRows,
  afterBlindAlert,
  blindAlert,
  decideBlindAlert,
  nextCheckedState,
  nextSkippedState,
  readPhoneRows,
  staleAlert,
  type StaleState,
} from "./stale-numbers";

/** Side effects, swappable by the tests (production never reassigns them). */
export const reconcileDeps = {
  provider: () => numberProvider("twilio"),
  alert: alertAdmins,
  log: logEvent,
  known: () => knownNumbers(),
  phoneRows: readPhoneRows,
  staleStore: dbStaleStore,
};

/** stale: null = the reverse check was skipped this run (never a count built on a partial list). */
export type ReconcileSummary = { listed: number; unknown: number; stale: number | null };

/** Why the reverse check reported nothing this run (the event's `<reason>`). */
export type StaleSkipReason = "list_failed" | "list_timeout" | "list_invalid" | "provider_not_real" | "rows_read_failed";

function listFailureReason(e: unknown): StaleSkipReason {
  const name = e instanceof Error ? e.name : "";
  return name === "TimeoutError" || name === "AbortError" ? "list_timeout" : "list_failed";
}

async function readStaleState(): Promise<StaleState | null> {
  try {
    return await reconcileDeps.staleStore.read();
  } catch {
    return null;
  }
}

/** The blind-spot warning / reminder / recovery due for this state; returns the state to store. Never throws. */
async function withBlindAlert(state: StaleState, now: number): Promise<StaleState> {
  const kind = decideBlindAlert(state, now);
  if (!kind) return state;
  let sent = false;
  try {
    sent = await reconcileDeps.alert(blindAlert(kind, state, now));
  } catch {
    // Never fail the cron.
  }
  return afterBlindAlert(state, kind, sent, now);
}

async function writeStaleState(state: StaleState): Promise<void> {
  try {
    await reconcileDeps.staleStore.write(state);
  } catch (e) {
    console.error("[number-reconcile] stale state write failed:", e instanceof Error ? e.message : "error");
  }
}

/** The reverse check reports NOTHING this run: the event, the state's last-run fields; no alert. Never throws. */
async function staleCheckSkipped(reason: StaleSkipReason, now: Date): Promise<void> {
  try {
    const prev = await readStaleState();
    const t = now.getTime();
    await writeStaleState(await withBlindAlert(nextSkippedState(prev, reason, t), t));
    await reconcileDeps.log({
      source: "web",
      event: "provider_numbers_stale_check_skipped",
      message: `stale check skipped: ${reason}`,
      level: "warn",
      metadata: { reason },
    });
  } catch {
    // Never fail the cron.
  }
}

/** The reverse check on a COMPLETE list. Returns the stale count, or null when it was skipped. Never throws. */
async function checkStaleRows(listed: OwnedNumber[], ignore: Set<string>, now: Date): Promise<number | null> {
  let rows;
  try {
    rows = await reconcileDeps.phoneRows();
  } catch {
    await staleCheckSkipped("rows_read_failed", now);
    return null;
  }
  const stale = findStaleRows(rows, listed, ignore);
  const t = now.getTime();
  const prev = await readStaleState();
  const decision = decideStaleAlert(prev, stale, t);
  let sent = false;
  if (decision) {
    try {
      sent = await reconcileDeps.alert(staleAlert(decision, stale, prev, t));
    } catch {
      // alertAdmins never throws; a swapped dep might. Never fail the cron.
    }
  }
  await writeStaleState(await withBlindAlert(nextCheckedState(prev, stale, decision, sent, t), t));
  await reconcileDeps
    .log({
      source: "web",
      event: "provider_numbers_stale_checked",
      message: `Numéros enregistrés chez nous que l'opérateur ne liste plus : ${stale.length}`,
      level: stale.length ? "warn" : "info",
      metadata: { stale: stale.length, alert: decision, sent },
    })
    .catch(() => undefined);
  return stale.length;
}

/** PROVIDER_NUMBERS_RECONCILE_IGNORE → the set of E.164 numbers / SIDs held on purpose outside the app. */
export function reconcileIgnoreList(raw: string | undefined = process.env.PROVIDER_NUMBERS_RECONCILE_IGNORE): Set<string> {
  return new Set(
    (raw ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

async function knownNumbers(): Promise<Set<string>> {
  const known = new Set<string>();
  const rows = await db.select({ e164: phoneNumbers.phoneNumber, sid: phoneNumbers.twilioSid }).from(phoneNumbers);
  const C = connectorNumberClaims;
  const claims = await db
    .select({ e164: C.e164, sid: C.twilioSid })
    .from(C)
    .where(sql`(${C.status} IN ('pending', 'unknown', 'active', 'releasing') OR ${failedUnreleasedSql()})`);
  for (const r of [...rows, ...claims]) {
    if (r.e164) known.add(r.e164);
    if (r.sid) known.add(r.sid);
  }
  return known;
}

/**
 * VP 04/12: ONE admin-only alert a day listing EVERY unknown number in full
 * (E.164, not masked), each with its SID and its provider friendly name, so
 * the first run is the inventory (PROVIDER_NUMBERS_RECONCILE_IGNORE ships
 * unset). Key provider_numbers_unknown:<Israel day>, deduped 24 h.
 */
export function unknownNumbersAlert(numbers: Array<{ sid: string; phoneNumber: string; friendlyName: string }>, day: string) {
  return {
    key: `provider_numbers_unknown:${day}`,
    subject: `Provider numbers unknown to the app: ${numbers.length}`,
    body: [
      `The provider account holds ${numbers.length} number(s) the app does not know (no phone_numbers row, no open connector claim). They may be billed for nothing:`,
      ...numbers.map((n) => `- ${n.phoneNumber} | SID ${n.sid} | friendly name: ${n.friendlyName.slice(0, 80) || "(none)"}`),
      "Release the ones not needed in the provider console, or list the ones kept on purpose in PROVIDER_NUMBERS_RECONCILE_IGNORE (E.164 or SID, comma-separated).",
    ].join("\n"),
    dedupMs: 24 * 3600_000,
    severity: "warning" as const,
  };
}

/**
 * Lists the provider's numbers (read-only), alerts once a day per number we
 * don't know, and runs the reverse check (stale phone rows) on the same list.
 * Throws if the list fails (the reverse check recorded as skipped first).
 */
export async function reconcileProviderNumbers(now: Date = new Date()): Promise<ReconcileSummary> {
  let provider;
  let listed: OwnedNumber[];
  try {
    provider = await reconcileDeps.provider();
    listed = await provider.listOwned();
  } catch (e) {
    await staleCheckSkipped(listFailureReason(e), now);
    throw e;
  }
  const ignore = reconcileIgnoreList();
  // The reverse check first, on its own failure path: the unknown check below
  // throwing never leaves it unrecorded.
  let stale: number | null = null;
  if (!Array.isArray(listed)) await staleCheckSkipped("list_invalid", now);
  // The dry provider holds nothing by design: every row would look stale.
  else if (provider.kind !== "twilio") await staleCheckSkipped("provider_not_real", now);
  else stale = await checkStaleRows(listed, ignore, now);
  const known = await reconcileDeps.known();
  const day = israelDay(now);
  const unknownNumbers = listed.filter((n) => !(known.has(n.sid) || known.has(n.phoneNumber) || ignore.has(n.sid) || ignore.has(n.phoneNumber)));
  const unknown = unknownNumbers.length;
  if (unknown) {
    try {
      await reconcileDeps.alert(unknownNumbersAlert(unknownNumbers, day));
    } catch {
      // alertAdmins never throws; a swapped dep might. Never fail the cron.
    }
  }
  await reconcileDeps.log({
    source: "web",
    event: "provider_numbers_reconciled",
    message: `Numéros chez l'opérateur : ${listed.length} listés, ${unknown} inconnus`,
    level: unknown ? "warn" : "info",
    metadata: { listed: listed.length, unknown },
  });
  return { listed: listed.length, unknown, stale };
}

/** The daily cron's call: never throws (fail-open), the error class logged and returned. */
export async function runProviderReconcileSafe(now: Date = new Date()): Promise<ReconcileSummary | { error: string }> {
  try {
    return await reconcileProviderNumbers(now);
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    await reconcileDeps.log({ source: "web", event: "provider_numbers_reconcile_failed", message: "Rapprochement des numéros chez l'opérateur échoué", level: "error", metadata: { error } }).catch(() => undefined);
    try {
      await reconcileDeps.alert({
        key: `provider_numbers_reconcile_failed:${israelDay(now)}`,
        subject: "Provider numbers reconciliation failed",
        body: "The daily list of the provider's numbers failed: unknown numbers are not checked today. See the provider_numbers_reconcile_failed event.",
        dedupMs: 24 * 3600_000,
        severity: "warning",
      });
    } catch {
      // Never fail the cron.
    }
    return { error };
  }
}

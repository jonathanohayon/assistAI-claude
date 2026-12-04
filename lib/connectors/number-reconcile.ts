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
// Hooked to the daily-digest cron (app/api/cron/daily-digest, 07:05 Israel),
// fail-open: a failing list never fails the digest (logged + returned).
// The provider is reached lazily (lib/connectors/numbers-provider.ts): no
// static path to a Twilio client.

import { sql } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { connectorNumberClaims, phoneNumbers } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

import { failedUnreleasedSql } from "./number-claims";
import { israelDay } from "./number-cap";
import { numberProvider } from "./numbers-provider";

/** Side effects, swappable by the tests (production never reassigns them). */
export const reconcileDeps = {
  provider: () => numberProvider("twilio"),
  alert: alertAdmins,
};

export type ReconcileSummary = { listed: number; unknown: number };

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

/** Lists the provider's numbers (read-only) and alerts once a day per number we don't know. Throws if the list fails. */
export async function reconcileProviderNumbers(now: Date = new Date()): Promise<ReconcileSummary> {
  const provider = await reconcileDeps.provider();
  const listed = await provider.listOwned();
  const known = await knownNumbers();
  const ignore = reconcileIgnoreList();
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
  await logEvent({
    source: "web",
    event: "provider_numbers_reconciled",
    message: `Numéros chez l'opérateur : ${listed.length} listés, ${unknown} inconnus`,
    level: unknown ? "warn" : "info",
    metadata: { listed: listed.length, unknown },
  });
  return { listed: listed.length, unknown };
}

/** The daily cron's call: never throws (fail-open), the error class logged and returned. */
export async function runProviderReconcileSafe(now: Date = new Date()): Promise<ReconcileSummary | { error: string }> {
  try {
    return await reconcileProviderNumbers(now);
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    await logEvent({ source: "web", event: "provider_numbers_reconcile_failed", message: "Rapprochement des numéros chez l'opérateur échoué", level: "error", metadata: { error } }).catch(() => undefined);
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

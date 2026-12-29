// Connector numbers (B5): propose a short list of numbers with a signed offer
// token, claim one of them (explicit, idempotent), and the cleanup. SERVER-ONLY. The routes (app/api/dashboard/connectors/
// numbers/*) gate first (lib/connectors/numbers-gate.ts: CONNECTOR_NUMBERS,
// then CONNECTORS_WRITE); `kind` is the provider the switch picked for this
// session (dry = the fake, twilio = real money).
//
// Search ≠ buy: propose only searches. A purchase only ever happens in
// claimNumber, on an explicit request carrying a client idempotency key.
//
// Claim, in order (the claim ATTACHES the number to an existing connector:
// the agent is created numberless and tested first, then gets its number):
//   1. the body: a country we know (else 400 country_unavailable; closed ones
//      are refused at 3b), an E.164 the provider could sell for it (real:
//      the country's prefix; dry: a +1555 mock), a UUID idempotencyKey, a
//      UUID connectorId (REQUIRED); then THE OFFER (lib/connectors/
//      offer-token.ts): a valid offerToken issued by propose to this account
//      for this connector, naming this number, not expired, else 400
//      offer_invalid / offer_expired (before the replay, the rate limit and
//      any DB write);
//   2. the key already used by this account → the SAME result, no purchase
//      (active → the same 201; pending → 409 claim_in_progress, retry; failed
//      → the same 502 purchase_failed; releasing / released → 409
//      claim_released); the key used for ANOTHER connector → 409
//      idempotency_conflict;
//   3. per-account rate limit;
//   3b. outside Israel, the country rule AGAIN (./number-countries.ts): our
//      list, then the supplier: closed → 400 country_unavailable, dearer than
//      our list says → 400 offer_expired, this number gone → 409 number_taken, not
//      readable → 502 purchase_failed; nothing bought in any of them;
//   4. under the account lock (users row FOR UPDATE): the key again (a
//      concurrent replay), the account active (active / trialing, or an
//      admin), the connector (attachTargetRefusal: the caller's own and live,
//      else 404 not_found; on the claimer's site, else 409 number_wrong_site;
//      numberless, else 409 connector_has_number), no other claim in flight
//      for it (409 claim_in_progress), then the slots: the account's OTHER
//      live connectors + the pending legacy card + unlinked claims not
//      attached yet (the target connector already holds its slot). Trial: the
//      B1 trial limit (default 2, trial_limit); a trial's number entitlement
//      stays ONE (number_entitlement_trial_used for the 2nd agent). Paid: the FIRST is included; beyond it,
//      canAddConnector's codes (max_reached / orders_closed), and with orders
//      open 409 extra_number_unavailable (paid extras are B6), except on an
//      ADMIN account (internal tests) and a FREE UNLIMITED vox account (lib/
//      free-unlimited.ts: one number per agent up to the paid limit). All of
//      it is ./number-rule.ts, which the agent's page reads too. The number not already in phone_numbers
//      (409 number_taken). Then THE GLOBAL DAILY CAP (lib/connectors/
//      number-cap.ts): under a fixed advisory lock, the purchases of the last
//      24 h across ALL accounts; at CONNECTOR_NUMBER_DAILY_CAP (default 5) →
//      409 daily_purchase_cap + one admin alert per hour, nothing bought (an
//      ADMIN account is counted, never blocked). Then the claim row "pending"
//      is committed (linked
//      to the connector): a concurrent claim for the same connector now gets
//      409 claim_in_progress (one wins);
//   5. the purchase via lib/phone/provision.ts (buy → LiveKit → the
//      phone_numbers row + the claim "active" + connectors.phone_number_id,
//      in ONE transaction); any failure after the purchase (the connector
//      deleted or numbered meanwhile included) releases the number (and its
//      trunk entry): no row, the claim "failed", the connector stays
//      numberless, 502 purchase_failed;
//   6. → 201 { phoneNumberId, e164, connectorId, connector, page } + one
//      admin alert per purchase (number_purchased:<claimId>; the number
//      masked; fail-open: a failing alert never fails the claim).
//
// The claim ↔ connector link: connector_number_claims.connector_id (migration
// 0070), written by the claim's insert; the stored idempotency_key is the
// client key alone. The rows made before 0070 kept the old key form
// "<client key>:<connectorId>" with connector_id NULL: both forms are read
// through lib/connectors/claim-connector.ts (claimKeyWhere, claimConnectorId,
// claimForConnectorWhere), always under the account lock before an insert,
// so one client key never serves two connectors.
//
// The cleanup (runConnectorNumberCleanup, cron app/api/cron/connector-numbers):
//   - pending older than 1 h (a crashed request): its row exists → active,
//     else → unknown (it may have been bought before the crash);
//   - unknown (a purchase whose answer was lost, VP 04/12): looked up at the
//     provider by its friendly name → attached, released, or nothing bought
//     (reconcileUnknownClaim), one admin alert either way;
//   - active, older than 24 h, attached to no live connector → releasing,
//     under the account lock (a concurrent attach can't slip in);
//   - active whose phone_numbers row is gone → releasing (NEVER released on
//     trust: the provider release confirms it, VP 04/12);
//   - releasing → releaseClaim again (the retry);
//   - failed WITH a SID whose release was never confirmed → retried every
//     run (retryFailedRelease); past RELEASE_ATTEMPTS_BEFORE_CRITICAL failed
//     attempts, a CRITICAL alert.
// Every claim it settles, fails or queues is logged with its connector
// (claimConnectorId: the column, or the old key form on an old row).

import { and, eq, inArray, lt, sql } from "drizzle-orm";

import { numberRouteRefused } from "@/lib/admin/account-site-rules";
import { db } from "@/lib/db";
import { connectorNumberClaims, phoneNumbers, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import type { ProviderKind } from "@/lib/phone/provider";
import { DRY_PREFIX, isDryNumber } from "@/lib/phone/dry-provider";
import { boundedTrunkCall, provisionNumber, type ProvisionResult, TRUNK_ADD_TIMEOUT_MS, TRUNK_REMOVE_TIMEOUT_MS } from "@/lib/phone/provision";
import { getCatalogueRow } from "@/lib/products";
import { connectorNumberLookupFailedEvent, connectorNumberPurchaseUnknownEvent, connectorNumberSearchFailedEvent } from "@/lib/provider-failure-events";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import { notTryAccount } from "@/lib/voice-try/predicate";

import { claimConnectorId, claimKeyWhere } from "./claim-connector";
import { e164Contains, parseContains } from "./number-contains";
import { connectorsInTrial } from "./entitlement";
import { attachRefusal, capRefuses, NUMBER_RULE_ACCOUNT_PICK, numberRuleRefusal, type NumberRuleRefusal } from "./number-rule";
import { capHitAlert, connectorNumberDailyCap, israelHour, lockAndCountRecentPurchases, maskE164, purchaseAlert, purchaseRefusedAlert } from "./number-cap";
import { numberCountryDeps, numberTerms, recheckOffer } from "./number-countries";
import { ALWAYS_OPEN_COUNTRY, DIAL_CODES } from "./number-country-rule";
import { defaultConnectorLimits } from "./limits";
import { loadConnectorsPage } from "./page";
import {
  alertReleaseFailed,
  claimEventUserId,
  failedUnreleasedSql,
  noteFailedAttempt,
  removeSettledDeletionRows,
  numberClaimDeps,
  PENDING_STALE_AFTER_MS,
  releaseClaim,
  retryFailedRelease,
  UNATTACHED_RELEASE_AFTER_MS,
} from "./number-claims";
import { isConnectorUuid } from "./validate";
import { issueOffer, OFFER_MAX_NUMBERS, offerKey, offerTerms, offerTokenDeps, verifyOffer } from "./offer-token";
import { attachClaimedNumber, claimTarget, type ConnectorActor, type WriteOutcome } from "./write";

/** The attach step, swappable by the tests (production never reassigns it). */
export const claimAttachDeps = { attach: attachClaimedNumber };

/**
 * The claim's bound on the LiveKit trunk add, and the bound on the trunk
 * removal (the claim's rollback and the reconcile) (lib/phone/provision.ts TRUNK_ADD_TIMEOUT_MS / TRUNK_REMOVE_TIMEOUT_MS);
 * the tests shorten them, production never reassigns them.
 */
export const claimTimeouts = { trunkAddMs: TRUNK_ADD_TIMEOUT_MS, trunkRemoveMs: TRUNK_REMOVE_TIMEOUT_MS };

type Refused = Extract<WriteOutcome, { ok: false }>;
const no = (status: Refused["status"] | 502, body: Refused["body"]) => ({ ok: false as const, status, body });
export type NumbersOutcome = { ok: true; status: 200 | 201; body: Record<string, unknown> } | ReturnType<typeof no>;

/** A refusal of the number rule → 404 not_found, else 409 + its code. */
const refused = (error: NumberRuleRefusal) => no(error === "not_found" ? 404 : 409, { error });

const E164_RE = /^\+[1-9]\d{7,14}$/;
const MAX_EXCLUDE = 50;
const SEARCH_SIZE = 20;

export const PROPOSE_RATE = { windowMs: 10 * 60_000, perAccount: 60, global: 2000 };
export const CLAIM_RATE = { windowMs: 60 * 60_000, perAccount: 10, global: 200 };

const source = (a: ConnectorActor) => (a.viaAsUserId ? ("admin" as const) : ("web" as const));

/** A country code we can name a number for, or null. It may still be closed: numberTerms decides. */
export function knownCountry(raw: unknown): string | null {
  const c = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return Object.hasOwn(DIAL_CODES, c) ? c : null;
}

/** Whether `kind` could sell this E.164 in this country. */
function sellable(kind: ProviderKind, country: string, e164: string): boolean {
  if (!E164_RE.test(e164)) return false;
  return kind === "dry" ? isDryNumber(e164) : e164.startsWith(`+${DIAL_CODES[country]}`);
}

/** The supplier could not be asked (the search, or the recheck before a purchase). */
async function logSearchFailed(a: ConnectorActor, country: string, kind: ProviderKind, e: unknown): Promise<void> {
  await logEvent({
    source: source(a),
    event: "connector_number_search_failed",
    level: "error",
    userId: a.userId,
    // A closed outcome, never the provider's text (lib/provider-failure-events.ts).
    ...connectorNumberSearchFailedEvent({ country, provider: kind }, e),
  });
}

async function rateLimited(bucket: string, accountId: string, rule: typeof CLAIM_RATE): Promise<NumbersOutcome | null> {
  const rl = await consumeRateLimit({ bucket, accountId, ...rule });
  return rl.ok ? null : no(429, { error: "rate_limited", scope: rl.scope, retryAfterSec: rl.retryAfterSec });
}

// ── GET …/numbers/propose ───────────────────────────────────────────────

/**
 * ?country=IL&connectorId=<uuid>[&exclude=+972…,+972…][&contains=<2–8 digits>] → { numbers: [≤ 5 ×
 * { e164, label? }], number: numbers[0] ?? null, offerToken }. Never buys.
 * `number` stays for the clients that read one number. connectorId is
 * REQUIRED (the token is bound to it): the caller's own, live connector, else
 * 404 not_found (never an oracle on another account's ids). Each call issues
 * a FRESH token naming exactly the numbers it answers ("Voir d'autres" =
 * propose again with the shown ones in ?exclude); an earlier token stays
 * valid for its own numbers until it expires. No numbers → offerToken null.
 * `contains` (#722, lib/connectors/number-contains.ts): digits the number must
 * carry after its country prefix; refused (400 invalid_query, fields
 * ["contains"]) BEFORE any read, the rate limit or the search. Every result is
 * re-checked here, whatever the provider did with the pattern. The token is
 * unchanged: it names the exact numbers shown, so a filter only narrows what
 * a claim could buy.
 */
export async function proposeNumber(
  a: ConnectorActor,
  kind: ProviderKind,
  q: { country: string | null; exclude: string | null; connectorId?: string | null; contains?: string | null },
): Promise<NumbersOutcome> {
  const country = knownCountry(q.country);
  if (!country || (country !== ALWAYS_OPEN_COUNTRY && !numberCountryDeps.worldOpen())) return no(400, { error: "country_unavailable" });
  if (!isConnectorUuid(q.connectorId)) return no(400, { error: "invalid_query", fields: ["connectorId"] });
  const connectorId = (q.connectorId as string).toLowerCase();
  const contains = parseContains(q.contains);
  if (!contains.ok) return no(400, { error: "invalid_query", fields: ["contains"] });
  const digits = contains.digits;
  const exclude = new Set(
    (q.exclude ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => E164_RE.test(s))
      .slice(0, MAX_EXCLUDE),
  );
  // The vox try account (#669) never gets a number: read as absent.
  const [account] = await db.select({ site: users.site }).from(users).where(and(eq(users.id, a.userId), notTryAccount(users.id))).limit(1);
  if (!account) return no(404, { error: "not_found" });
  const target = await claimTarget(db, connectorId);
  if (!target || target.userId !== a.userId || target.deletedAt !== null) return no(404, { error: "not_found" });
  const terms = await numberTerms(country, account.site);
  if (!terms) return no(400, { error: "country_unavailable" });
  // No key → no claim could ever pass: refuse before searching (fail closed).
  if (!offerKey()) return no(503, { error: "offer_unavailable" });
  const limited = await rateLimited("connector_number_propose", a.userId, PROPOSE_RATE);
  if (limited) return limited;
  let found;
  try {
    const provider = await numberClaimDeps.provider(kind);
    found = await provider.search({ countryCode: country, limit: SEARCH_SIZE, ...(digits ? { contains: digits } : {}), ...(country === ALWAYS_OPEN_COUNTRY ? {} : { numberType: terms.type }) });
  } catch (e) {
    await logSearchFailed(a, country, kind, e);
    return no(502, { error: "search_failed" });
  }
  const prefix = kind === "dry" ? DRY_PREFIX : `+${DIAL_CODES[country]}`;
  const candidates = found.filter((n) => sellable(kind, country, n.e164) && !exclude.has(n.e164) && e164Contains(n.e164, digits, prefix));
  const taken = candidates.length
    ? new Set(
        (
          await db
            .select({ e164: phoneNumbers.phoneNumber })
            .from(phoneNumbers)
            .where(inArray(phoneNumbers.phoneNumber, candidates.map((n) => n.e164)))
        ).map((r) => r.e164),
      )
    : new Set<string>();
  const seen = new Set<string>();
  const numbers = candidates
    .filter((n) => !taken.has(n.e164) && !seen.has(n.e164) && seen.add(n.e164))
    .slice(0, OFFER_MAX_NUMBERS)
    .map((n) => ({ e164: n.e164, ...(n.label ? { label: n.label } : {}) }));
  const offerToken = numbers.length ? issueOffer({ userId: a.userId, connectorId, e164s: numbers.map((n) => n.e164), terms }) : null;
  return { ok: true, status: 200, body: { numbers, number: numbers[0] ?? null, offerToken } };
}

// ── POST …/numbers/claim ────────────────────────────────────────────────

/** offerToken: propose's token ("" when the body had none: refused as offer_invalid by the claim). */
export type ClaimInput = { e164: string; country: string; idempotencyKey: string; connectorId: string; offerToken: string };

/** The body → the input, or a 400 (country_unavailable first). */
export function parseClaim(body: unknown): { ok: true; value: ClaimInput } | { ok: false; outcome: NumbersOutcome } {
  const b = (typeof body === "object" && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const country = knownCountry(b.country);
  if (typeof b.country === "string" && !country) return { ok: false, outcome: no(400, { error: "country_unavailable" }) };
  const bad: string[] = [];
  if (!country) bad.push("country");
  if (typeof b.e164 !== "string" || !E164_RE.test(b.e164)) bad.push("e164");
  if (!isConnectorUuid(b.idempotencyKey)) bad.push("idempotencyKey");
  if (!isConnectorUuid(b.connectorId)) bad.push("connectorId");
  if (bad.length) return { ok: false, outcome: no(400, { error: "invalid_body", fields: bad }) };
  return {
    ok: true,
    value: {
      e164: b.e164 as string,
      country: country!,
      idempotencyKey: (b.idempotencyKey as string).toLowerCase(),
      connectorId: (b.connectorId as string).toLowerCase(),
      offerToken: typeof b.offerToken === "string" ? b.offerToken : "",
    },
  };
}

/** attachRefusal (./number-rule.ts) as the claim's HTTP outcome. */
export function attachTargetRefusal(...args: Parameters<typeof attachRefusal>): NumbersOutcome | null {
  const refusal = attachRefusal(...args);
  return refusal && refused(refusal);
}

const claimed = async (userId: string, c: { phoneNumberId: string | null; e164: string; connectorId: string }): Promise<NumbersOutcome> => {
  const page = await loadConnectorsPage(userId);
  return {
    ok: true,
    status: 201,
    body: {
      phoneNumberId: c.phoneNumberId,
      e164: c.e164,
      connectorId: c.connectorId,
      connector: page?.connectors.find((x) => x.id === c.connectorId) ?? null,
      page,
    },
  };
};

/** The result an already-used key gives back (no purchase). */
async function replay(c: typeof connectorNumberClaims.$inferSelect, connectorId: string): Promise<NumbersOutcome> {
  if (claimConnectorId(c) !== connectorId) return no(409, { error: "idempotency_conflict" });
  if (c.status === "active" && c.phoneNumberId) return claimed(c.userId, { phoneNumberId: c.phoneNumberId, e164: c.e164, connectorId });
  // unknown: the purchase's answer was lost; the cleanup settles it (attached or released).
  if (c.status === "pending" || c.status === "unknown") return no(409, { error: "claim_in_progress" });
  if (c.status === "failed") return no(502, { error: "purchase_failed" });
  return no(409, { error: "claim_released" });
}

/** The claim made with this client key (either stored form; linked to any connector, or unlinked). */
const findKey = (r: Pick<typeof db, "select">, userId: string, key: string) =>
  r.select().from(connectorNumberClaims).where(claimKeyWhere(userId, key)).orderBy(connectorNumberClaims.createdAt).limit(1);

class Stop extends Error {
  constructor(readonly outcome: NumbersOutcome) {
    super("stop");
  }
}

/** An admin alert that never fails the claim (fail-open, awaited). */
async function safeAlert(args: Parameters<typeof numberClaimDeps.alert>[0]): Promise<void> {
  try {
    await numberClaimDeps.alert(args);
  } catch {
    // alertAdmins never throws; a swapped dep might. Never fail the claim.
  }
}

export async function claimNumber(a: ConnectorActor, kind: ProviderKind, input: ClaimInput): Promise<NumbersOutcome> {
  if (input.country !== ALWAYS_OPEN_COUNTRY && !numberCountryDeps.worldOpen()) return no(400, { error: "country_unavailable" });
  if (!sellable(kind, input.country, input.e164)) return no(400, { error: "invalid_body", fields: ["e164"] });
  // THE OFFER: only a number propose offered THIS account for THIS connector,
  // in the last OFFER_TTL_MS. Before the replay, the rate limit and any write.
  const offer = verifyOffer(input.offerToken, { userId: a.userId, connectorId: input.connectorId, e164: input.e164, country: input.country }, offerKey(), offerTokenDeps.now());
  if (offer) return no(400, { error: offer });
  const [prior] = await findKey(db, a.userId, input.idempotencyKey);
  if (prior) return replay(prior, input.connectorId);
  const limited = await rateLimited("connector_number_claim", a.userId, CLAIM_RATE);
  if (limited) return limited;
  // The offer's terms, asked again: our list, then the supplier itself. After
  // the replay (a claim already made is answered whatever the country became).
  const [buyer] = await db.select({ site: users.site }).from(users).where(eq(users.id, a.userId)).limit(1);
  // The price is OUR list's (the offer does not carry it: a browser can read an offer).
  const terms = await numberTerms(input.country, buyer?.site ?? null);
  if (!terms) return no(400, { error: "country_unavailable" });
  if (terms.type !== offerTerms(input.offerToken).type) return no(400, { error: "offer_expired" });
  const recheckStart = performance.now();
  try {
    const refusal = await recheckOffer(kind, terms, input.e164);
    if (refusal) return no(refusal === "number_taken" ? 409 : 400, { error: refusal });
  } catch (e) {
    await logSearchFailed(a, input.country, kind, e);
    // Nothing was bought.
    return no(502, { error: "purchase_failed" });
  }
  const recheckMs = Math.round(performance.now() - recheckStart);
  const catalogue = await getCatalogueRow();
  const limits = catalogue.connectorLimits ?? defaultConnectorLimits();

  // 4. Under the account lock: the key, the account, the connector, the slots, the number; then "pending".
  let claimId = "";
  let again: typeof connectorNumberClaims.$inferSelect | null = null;
  const cap = connectorNumberDailyCap();
  // Set inside the transaction's callback (`as`: TS does not track closure writes).
  let capHit = null as { count: number; site: string } | null;
  let watched = null as { count: number; site: string; plan: "trial" | "paid" | "admin" } | null;
  try {
    await db.transaction(async (tx) => {
      const [account] = await tx
        .select(NUMBER_RULE_ACCOUNT_PICK)
        .from(users)
        // The vox try account (#669) never gets a number: read as absent.
        .where(and(eq(users.id, a.userId), notTryAccount(users.id)))
        .for("update");
      if (!account) throw new Stop(no(404, { error: "not_found" }));
      // SITE10: a leads account never gets a number (an inbound route), before anything else is read.
      if (numberRouteRefused(account.site)) throw new Stop(no(409, { error: "wrong_site" }));
      [again] = await findKey(tx, a.userId, input.idempotencyKey);
      if (again) return;
      // THE RULE (./number-rule.ts), decided here under the account lock: a
      // twin claim of this account waits on it, then sees this one's
      // "pending" row. The agent's page asks the same rule, unlocked.
      const refusal = await numberRuleRefusal(tx, account, { userId: a.userId, connectorId: input.connectorId }, limits);
      if (refusal) throw new Stop(refused(refusal));
      const [taken] = await tx.select({ id: phoneNumbers.id }).from(phoneNumbers).where(eq(phoneNumbers.phoneNumber, input.e164)).limit(1);
      if (taken) throw new Stop(no(409, { error: "number_taken" }));
      // The global daily cap, LAST before the pending row (every other refusal
      // keeps its own reason). The advisory lock is held until this
      // transaction commits the pending row: a racing claim counts it.
      const recent = await lockAndCountRecentPurchases(tx);
      if (capRefuses(recent, cap, account.role)) {
        capHit = { count: recent, site: account.site };
        throw new Stop(no(409, { error: "daily_purchase_cap" }));
      }
      watched = { count: recent + 1, site: account.site, plan: account.role === "admin" ? "admin" : connectorsInTrial(account) ? "trial" : "paid" };
      const [row] = await tx
        .insert(connectorNumberClaims)
        .values({
          userId: a.userId,
          site: account.site,
          idempotencyKey: input.idempotencyKey,
          connectorId: input.connectorId,
          e164: input.e164,
          countryCode: input.country,
          provider: kind,
          status: "pending",
        })
        .returning({ id: connectorNumberClaims.id });
      claimId = row.id;
    });
  } catch (e) {
    if (e instanceof Stop) {
      if (capHit) await safeAlert(capHitAlert({ hour: israelHour(numberClaimDeps.now()), count: capHit.count, cap, accountId: a.userId, site: capHit.site }));
      return e.outcome;
    }
    throw e;
  }
  if (again) return replay(again, input.connectorId);

  // 5. The purchase (no DB lock held during the provider calls), then ONE
  // transaction: the number row, the claim active, the connector numbered.
  const provider = await numberClaimDeps.provider(kind);
  const result = await provisionNumber({
    provider,
    phoneNumber: input.e164,
    friendlyName: `connector claim ${claimId}`,
    rollbackTrunk: true,
    onReleaseError: () => undefined,
    trunkAddTimeoutMs: claimTimeouts.trunkAddMs,
    // The DB step failed after the trunk add and the trunk removal failed too:
    // the number may stay on the LiveKit allow-list (it is released at the
    // provider all the same). One admin-only line, fire-and-forget: a reason
    // class only, never the number or the provider's message.
    // Bounded (claimTimeouts.trunkRemoveMs): a hung removal never holds the claim; reported reason "timeout".
    trunkRemoveTimeoutMs: claimTimeouts.trunkRemoveMs,
    onTrunkRemoveFailed: (reason) => {
      void logEvent({
        source: source(a),
        event: "connector_number_trunk_remove_failed",
        message: "Retrait du numéro du trunk LiveKit échoué après un achat annulé",
        level: "warn",
        userId: a.userId,
        metadata: { claimId, connectorId: input.connectorId, provider: kind, where: "claim", reason },
      }).catch(() => undefined);
    },
    persist: async (purchased) =>
      db.transaction(async (tx) => {
        // The account lock again: a concurrent DELETE of the connector waits or wins.
        await tx.select({ id: users.id }).from(users).where(eq(users.id, a.userId)).for("update");
        const [num] = await tx
          .insert(phoneNumbers)
          .values({ userId: a.userId, phoneNumber: purchased.phoneNumber, label: "Agent", twilioSid: purchased.sid, countryCode: input.country })
          .returning({ id: phoneNumbers.id });
        const done = await tx
          .update(connectorNumberClaims)
          .set({ status: "active", phoneNumberId: num.id, twilioSid: purchased.sid, e164: purchased.phoneNumber, updatedAt: new Date() })
          .where(and(eq(connectorNumberClaims.id, claimId), eq(connectorNumberClaims.status, "pending")))
          .returning({ id: connectorNumberClaims.id });
        if (!done.length) throw new Error("claim no longer pending");
        const attached = await claimAttachDeps.attach(tx, { userId: a.userId, connectorId: input.connectorId, phoneNumberId: num.id });
        if (!attached) throw new Error("connector no longer numberless");
        return num.id;
      }),
  });

  if (!result.ok && result.stage === "trunk") {
    // Bought, but the LiveKit trunk add did not answer within the timeout:
    // nothing persisted, nothing released. "unknown" (only from "pending":
    // the guard against any second writer): the cleanup looks it up at the
    // provider by its friendly name, then attaches it (the trunk add again,
    // idempotent) or removes + releases it (reconcileUnknownClaim). The
    // add's late completion changes nothing (provision.ts step 7).
    await db
      .update(connectorNumberClaims)
      .set({ status: "unknown", updatedAt: new Date() })
      .where(and(eq(connectorNumberClaims.id, claimId), eq(connectorNumberClaims.status, "pending")));
    await logEvent({
      source: source(a),
      event: "connector_number_trunk_add_timeout",
      message: "Ajout du numéro au trunk LiveKit sans réponse : réglé par le nettoyage",
      level: "error",
      userId: a.userId,
      metadata: { claimId, connectorId: input.connectorId, provider: kind, timeoutMs: claimTimeouts.trunkAddMs },
    });
    return no(409, { error: "claim_in_progress" });
  }
  if (!result.ok && result.stage === "purchase" && result.unknown) {
    // The answer was lost (timeout / network / 5xx): the number MAY be bought.
    // "unknown" counts against the cap and the entitlement; the cleanup looks
    // it up at the provider by its friendly name ("connector claim <id>"),
    // then attaches it or releases it (lib/connectors/numbers.ts
    // reconcileUnknownClaim). The customer sees "in progress".
    await db.update(connectorNumberClaims).set({ status: "unknown", updatedAt: new Date() }).where(eq(connectorNumberClaims.id, claimId));
    await logEvent({
      source: source(a),
      event: "connector_number_purchase_unknown",
      level: "error",
      userId: a.userId,
      // Ids only: the provider's text (result.error) is stored nowhere (lib/provider-failure-events.ts).
      ...connectorNumberPurchaseUnknownEvent({ claimId, connectorId: input.connectorId, provider: kind }),
    });
    return no(409, { error: "claim_in_progress" });
  }
  if (!result.ok) {
    await reportClaimPurchaseFailure(a, kind, claimId, input.connectorId, result);
    if (result.stage === "purchase") await safeAlert(purchaseRefusedAlert({ claimId, country: input.country, accountId: a.userId, text: result.error }));
    return no(502, { error: "purchase_failed" });
  }
  await logEvent({
    source: source(a),
    event: "connector_number_claimed",
    message: "connector_number_claimed",
    userId: a.userId,
    // Audit row (lib/events/audit-events.ts): the number bought, by its claim (the number itself is on the claim row).
    // recheckMs: what the second look at the supplier cost the customer in waiting; never shown to them.
    metadata: { claimId, connectorId: input.connectorId, provider: kind, recheckMs },
  });
  if (watched) {
    await safeAlert(
      purchaseAlert({ claimId, accountId: a.userId, site: watched.site, plan: watched.plan, country: input.country, monthlyUsd: terms.monthlyUsd, e164: result.purchased.phoneNumber, count: watched.count, cap }),
    );
  }
  return claimed(a.userId, { phoneNumberId: result.value, e164: result.purchased.phoneNumber, connectorId: input.connectorId });
}

/**
 * A failed connector-number purchase ("purchase": nothing bought; "rollback":
 * bought then released / rolled back): the claim marked failed, ONE audit
 * row (ids + codes), one server-log line (claim + stage), the release alert
 * when a rollback could not release. The provider's error text (result.error)
 * is stored NOWHERE: it can carry a phone number and nothing masks the
 * server log (VP 17/12). Exported for its behavioural test
 * (scripts/tests/audit-events.test.ts).
 */
export async function reportClaimPurchaseFailure(
  a: ConnectorActor,
  kind: ProviderKind,
  claimId: string,
  connectorId: string,
  result: Extract<ProvisionResult<unknown>, { ok: false; stage: "purchase" | "rollback" }>,
): Promise<void> {
  const now = new Date();
  await db
    .update(connectorNumberClaims)
    .set({
      status: "failed",
      updatedAt: now,
      // A rolled-back purchase keeps its SID; released_at only once the release is CONFIRMED
      // (else the cleanup retries it: number-claims.ts retryFailedRelease).
      ...(result.stage === "rollback" ? { twilioSid: result.purchased.sid, ...(result.released ? { releasedAt: now } : {}) } : {}),
    })
    .where(eq(connectorNumberClaims.id, claimId));
  await logEvent({
    source: source(a),
    event: result.stage === "purchase" ? "connector_number_purchase_failed" : "connector_number_rollback",
    message: result.stage === "purchase" ? "connector_number_purchase_failed" : "connector_number_rollback",
    level: "error",
    userId: a.userId,
    // Audit row (lib/events/audit-events.ts): ids + codes only. The provider's
    // error text is stored nowhere (row or log).
    metadata: {
      claimId,
      connectorId,
      provider: kind,
      released: result.stage === "rollback" ? result.released : undefined,
    },
  });
  // The provider's error text can carry a phone number and nothing masks the
  // server log: log the claim and the stage only, never the text.
  console.error(`[connector-numbers] claim ${claimId} ${result.stage} failed`);
  if (result.stage === "rollback" && !result.released) {
    await alertReleaseFailed(claimId, { e164: result.purchased.phoneNumber, twilioSid: result.purchased.sid }, "A connector number purchase was rolled back but its release failed.");
  }
}

// ── The cleanup ─────────────────────────────────────────────────────────

/** An "unknown" purchase is looked up at the provider only this long after it started (the provider may still be finishing it). */
export const UNKNOWN_SETTLE_AFTER_MS = 5 * 60_000;

export type CleanupSummary = {
  settledPending: number;
  failedPending: number;
  queued: number;
  goneMarked: number;
  released: number;
  releaseFailed: number;
  unknownAttached: number;
  unknownReleased: number;
  unknownNothing: number;
  unknownRetry: number;
  failedReleased: number;
  failedRetry: number;
  /** Deleted accounts' rows removed, nothing being left to release. */
  recordsRemoved: number;
};

/**
 * The cleanup's audit line for one claim: its id and its connector, nothing
 * else (+ accountId when the account is gone: claimEventUserId).
 */
const cleanupLog = async (c: { id: string; userId: string; connectorId: string | null; idempotencyKey: string }, event: string, message: string) => {
  const owner = await claimEventUserId(c);
  await logEvent({ source: "web", event, message, userId: owner.userId, metadata: { claimId: c.id, ...owner.metadata, connectorId: claimConnectorId(c) } });
};

/** One admin alert per reconciled "unknown" claim (claim id only; the number masked). */
async function alertReconciled(claimId: string, outcome: "attached" | "released" | "nothing", e164?: string): Promise<void> {
  const text = {
    attached: "A connector number purchase that got no answer WAS bought: it is now attached to its agent.",
    released: "A connector number purchase that got no answer WAS bought, but could not be attached: it was released at the provider.",
    nothing: "A connector number purchase that got no answer was checked at the provider: nothing was bought.",
  }[outcome];
  await safeAlert({
    key: `connector_number_reconciled:${claimId}`,
    subject: "Connector number: purchase reconciled",
    body: `${text} Claim ${claimId}.${e164 ? ` Number ${maskE164(e164)}.` : ""}`,
    dedupMs: 24 * 3600_000,
    // A number bought without an answer is money: critical. Nothing bought: a warning.
    severity: outcome === "nothing" ? "warning" : "critical",
  });
}

class Undo extends Error {}

/**
 * An "unknown" claim (the purchase's answer was lost): the provider is asked
 * (READ-ONLY list) for the number named "connector claim <claimId>" (the
 * purchase's FriendlyName):
 *   - nothing → "failed" (no SID: nothing bought) + a warning alert;
 *   - found, its connector still the account's, live and numberless, and the
 *     account active / trialing (or an admin), and the number on no other
 *     row → LiveKit allow-list + the phone_numbers row + the claim "active" +
 *     the connector numbered (ONE transaction, the account lock) + a critical
 *     alert;
 *   - found but not attachable → released (LiveKit removal, provider
 *     release): "failed" with its SID + released_at, + a critical alert; the
 *     release failing → "failed" with its SID, released_at NULL (retried by
 *     retryFailedRelease) + the failed-attempt alert;
 *   - the lookup failing → stays "unknown" (retried next run) + the
 *     failed-attempt alert (CRITICAL past RELEASE_ATTEMPTS_BEFORE_CRITICAL).
 */
export async function reconcileUnknownClaim(c: typeof connectorNumberClaims.$inferSelect): Promise<"attached" | "released" | "nothing" | "retry"> {
  const C = connectorNumberClaims;
  let provider: Awaited<ReturnType<typeof numberClaimDeps.provider>>;
  let found: Array<{ sid: string; phoneNumber: string }>;
  try {
    provider = await numberClaimDeps.provider(c.provider as ProviderKind);
    found = await provider.listOwned({ friendlyName: `connector claim ${c.id}` });
  } catch (e) {
    const owner = await claimEventUserId(c);
    await logEvent({
      source: "web",
      event: "connector_number_lookup_failed",
      level: "error",
      userId: owner.userId,
      // A closed outcome, never the provider's text (lib/provider-failure-events.ts).
      ...connectorNumberLookupFailedEvent({ claimId: c.id, owner: owner.metadata }, e),
    });
    await noteFailedAttempt(c.id, "A connector number purchase that got no answer could not be checked at the provider.");
    return "retry";
  }
  const now = () => new Date();
  if (!found.length) {
    const r = await db.update(C).set({ status: "failed", updatedAt: now() }).where(and(eq(C.id, c.id), eq(C.status, "unknown"))).returning({ id: C.id });
    if (!r.length) return "retry";
    await cleanupLog(c, "connector_number_unknown_nothing", "Achat sans réponse vérifié : rien n'a été acheté");
    await alertReconciled(c.id, "nothing");
    return "nothing";
  }
  const n = found[0];
  const connectorId = claimConnectorId(c);
  let attached = false;
  try {
    await provider.addToTrunk(n.phoneNumber);
    attached = await db.transaction(async (tx) => {
      const [acc] = await tx.select({ s: users.subscriptionStatus, role: users.role, site: users.site }).from(users).where(eq(users.id, c.userId)).for("update");
      if (!acc || (acc.role !== "admin" && !["active", "trialing"].includes(acc.s))) return false;
      if (!connectorId) return false;
      if (attachTargetRefusal(await claimTarget(tx, connectorId), { userId: c.userId, site: acc.site })) return false;
      const [taken] = await tx.select({ id: phoneNumbers.id }).from(phoneNumbers).where(eq(phoneNumbers.phoneNumber, n.phoneNumber)).limit(1);
      if (taken) return false;
      const [num] = await tx
        .insert(phoneNumbers)
        .values({ userId: c.userId, phoneNumber: n.phoneNumber, label: "Agent", twilioSid: n.sid, countryCode: c.countryCode })
        .returning({ id: phoneNumbers.id });
      const done = await tx
        .update(C)
        .set({ status: "active", phoneNumberId: num.id, twilioSid: n.sid, e164: n.phoneNumber, updatedAt: now() })
        .where(and(eq(C.id, c.id), eq(C.status, "unknown")))
        .returning({ id: C.id });
      if (!done.length) throw new Undo();
      if (!(await claimAttachDeps.attach(tx, { userId: c.userId, connectorId, phoneNumberId: num.id }))) throw new Undo();
      return true;
    });
  } catch {
    attached = false;
  }
  if (attached) {
    await cleanupLog(c, "connector_number_unknown_attached", "Achat sans réponse vérifié : numéro acheté, rattaché à son agent");
    await alertReconciled(c.id, "attached", n.phoneNumber);
    return "attached";
  }
  // Best effort, bounded (claimTimeouts.trunkRemoveMs): a failure or a
  // timeout → ONE admin-only connector_number_trunk_remove_failed (where
  // "reconcile", a reason class, never the number), fire-and-forget; the
  // release below runs either way, as before.
  const removed = await boundedTrunkCall(() => provider.removeFromTrunk(n.phoneNumber), claimTimeouts.trunkRemoveMs);
  if (!removed.ok) {
    void (async () => {
      const owner = await claimEventUserId(c);
      await logEvent({
        source: "web",
        event: "connector_number_trunk_remove_failed",
        message: "Retrait du numéro du trunk LiveKit échoué (achat sans réponse vérifié, numéro libéré)",
        level: "warn",
        userId: owner.userId,
        metadata: { claimId: c.id, ...owner.metadata, connectorId, provider: c.provider, where: "reconcile", reason: removed.reason },
      });
    })().catch(() => undefined);
  }
  let released = true;
  try {
    await provider.release(n.sid);
  } catch {
    released = false;
  }
  const t = now();
  await db
    .update(C)
    .set({ status: "failed", twilioSid: n.sid, e164: n.phoneNumber, updatedAt: t, ...(released ? { releasedAt: t } : {}) })
    .where(and(eq(C.id, c.id), eq(C.status, "unknown")));
  if (!released) {
    await noteFailedAttempt(c.id, "A connector number bought without an answer could not be attached, and its release failed.");
    return "retry";
  }
  await cleanupLog(c, "connector_number_unknown_released", "Achat sans réponse vérifié : numéro acheté mais non rattachable, libéré");
  await alertReconciled(c.id, "released", n.phoneNumber);
  return "released";
}

export async function runConnectorNumberCleanup(now: Date = new Date()): Promise<CleanupSummary> {
  const out: CleanupSummary = {
    settledPending: 0,
    failedPending: 0,
    queued: 0,
    goneMarked: 0,
    released: 0,
    releaseFailed: 0,
    unknownAttached: 0,
    unknownReleased: 0,
    unknownNothing: 0,
    unknownRetry: 0,
    failedReleased: 0,
    failedRetry: 0,
    recordsRemoved: 0,
  };
  const C = connectorNumberClaims;

  // Pending past 1 h: a crashed claim request. Its row exists → active; else
  // the purchase's outcome is UNKNOWN (it may have been bought before the
  // crash): → "unknown", looked up at the provider just below.
  const stale = await db.select().from(C).where(and(eq(C.status, "pending"), lt(C.createdAt, new Date(now.getTime() - PENDING_STALE_AFTER_MS))));
  for (const c of stale) {
    const [num] = await db
      .select({ id: phoneNumbers.id, sid: phoneNumbers.twilioSid })
      .from(phoneNumbers)
      .where(and(eq(phoneNumbers.phoneNumber, c.e164), eq(phoneNumbers.userId, c.userId)))
      .limit(1);
    if (num) {
      await db.update(C).set({ status: "active", phoneNumberId: num.id, twilioSid: num.sid, updatedAt: now }).where(and(eq(C.id, c.id), eq(C.status, "pending")));
      out.settledPending++;
      await cleanupLog(c, "connector_number_pending_settled", "Prise de numéro interrompue : réglée (numéro présent)");
    } else {
      await db.update(C).set({ status: "unknown", updatedAt: now }).where(and(eq(C.id, c.id), eq(C.status, "pending")));
      out.failedPending++;
      await cleanupLog(c, "connector_number_pending_unknown", "Prise de numéro interrompue : vérification chez l'opérateur");
    }
  }

  // Unknown (a lost answer, or the crashed pending above): looked up at the provider.
  const unknown = await db.select().from(C).where(and(eq(C.status, "unknown"), lt(C.createdAt, new Date(now.getTime() - UNKNOWN_SETTLE_AFTER_MS))));
  for (const c of unknown) {
    const r = await reconcileUnknownClaim(c);
    if (r === "attached") out.unknownAttached++;
    else if (r === "released") out.unknownReleased++;
    else if (r === "nothing") out.unknownNothing++;
    else out.unknownRetry++;
  }

  // Active whose phone_numbers row is gone (released elsewhere: the trial's
  // Phase 3, an old admin row delete). NEVER marked released on trust (VP
  // 04/12): → releasing, so the release below CONFIRMS it at the provider
  // (both steps idempotent: a number already gone answers 404, tolerated).
  const gone = await db
    .update(C)
    .set({ status: "releasing", updatedAt: now })
    .where(and(eq(C.status, "active"), sql`${C.phoneNumberId} IS NULL`))
    .returning({ id: C.id });
  out.goneMarked = gone.length;

  // Active, unattached past 24 h → releasing, under the account lock.
  const old = await db
    .select({ id: C.id, userId: C.userId, connectorId: C.connectorId, idempotencyKey: C.idempotencyKey })
    .from(C)
    .where(and(eq(C.status, "active"), lt(C.createdAt, new Date(now.getTime() - UNATTACHED_RELEASE_AFTER_MS))));
  for (const c of old) {
    const queued = await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, c.userId)).for("update");
      const r = await tx
        .update(C)
        .set({ status: "releasing", updatedAt: now })
        .where(
          and(
            eq(C.id, c.id),
            eq(C.status, "active"),
            sql`NOT EXISTS (SELECT 1 FROM connectors k WHERE k.phone_number_id = ${C.phoneNumberId} AND k.deleted_at IS NULL)`,
          ),
        )
        .returning({ id: C.id });
      return r.length > 0;
    });
    if (queued) {
      out.queued++;
      await cleanupLog(c, "connector_number_release_queued", "Numéro de connecteur non rattaché depuis 24 h : libération");
    }
  }

  // Releasing (just queued, or a failed release on delete): release / retry.
  const releasing = await db.select({ id: C.id }).from(C).where(eq(C.status, "releasing"));
  for (const c of releasing) {
    if ((await releaseClaim(c.id)) === "released") out.released++;
    else out.releaseFailed++;
  }

  // Failed WITH a SID whose release was never confirmed (VP 04/12): retried every run until released.
  const failedHeld = await db.select({ id: C.id }).from(C).where(failedUnreleasedSql());
  for (const c of failedHeld) {
    if ((await retryFailedRelease(c.id)) === "released") out.failedReleased++;
    else out.failedRetry++;
  }

  out.recordsRemoved = await removeSettledDeletionRows();
  return out;
}

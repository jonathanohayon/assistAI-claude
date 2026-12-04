// Connector numbers (B5): propose one number, claim it (explicit, idempotent),
// and the cleanup. SERVER-ONLY. The routes (app/api/dashboard/connectors/
// numbers/*) gate first (lib/connectors/numbers-gate.ts: CONNECTOR_NUMBERS,
// then CONNECTORS_WRITE); `kind` is the provider the switch picked for this
// session (dry = the fake, twilio = real money).
//
// Search ≠ buy: propose only searches. A purchase only ever happens in
// claimNumber, on an explicit request carrying a client idempotency key.
//
// Claim, in order (the claim ATTACHES the number to an existing connector:
// the agent is created numberless and tested first, then gets its number):
//   1. the body: country in CONNECTOR_NUMBER_COUNTRIES (else 400
//      country_unavailable), an E.164 the provider could sell for it (real:
//      the country's prefix; dry: a +1555 mock), a UUID idempotencyKey, a
//      UUID connectorId (REQUIRED);
//   2. the key already used by this account → the SAME result, no purchase
//      (active → the same 201; pending → 409 claim_in_progress, retry; failed
//      → the same 502 purchase_failed; releasing / released → 409
//      claim_released); the key used for ANOTHER connector → 409
//      idempotency_conflict;
//   3. per-account rate limit;
//   4. under the account lock (users row FOR UPDATE): the key again (a
//      concurrent replay), the account active (active / trialing, or an
//      admin), the connector (attachTargetRefusal: the caller's own and live,
//      else 404 not_found; on the claimer's site, else 409 number_wrong_site;
//      numberless, else 409 connector_has_number), no other claim in flight
//      for it (409 claim_in_progress), then the slots: the account's OTHER
//      live connectors + the pending legacy card + unlinked claims not
//      attached yet (the target connector already holds its slot). Trial: 1
//      (B1 limits, trial_limit). Paid: the FIRST is included; beyond it,
//      canAddConnector's codes (max_reached / orders_closed), and with orders
//      open 409 extra_number_unavailable (paid extras are B6), except on an
//      ADMIN account (internal tests). The number not already in phone_numbers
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
//     else → failed + one admin alert (claim id only: check the provider);
//   - active, older than 24 h, attached to no live connector → releasing,
//     under the account lock (a concurrent attach can't slip in);
//   - active whose phone_numbers row is gone (the account deleted / its
//     trial numbers released by lib/release-user.ts) → released;
//   - releasing → releaseClaim again (the retry).
// Every claim it settles, fails or queues is logged with its connector
// (claimConnectorId: the column, or the old key form on an old row).

import { and, eq, inArray, lt, sql } from "drizzle-orm";

import { numberRouteRefused } from "@/lib/admin/account-site-rules";
import { db } from "@/lib/db";
import { connectorNumberClaims, phoneNumbers, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import type { ProviderKind } from "@/lib/phone/provider";
import { isDryNumber } from "@/lib/phone/dry-provider";
import { provisionNumber } from "@/lib/phone/provision";
import { getCatalogueRow } from "@/lib/products";
import { consumeRateLimit } from "@/lib/rate-limit-db";

import { claimConnectorId, claimForConnectorWhere, claimKeyWhere } from "./claim-connector";
import { canAddConnector, connectorsInTrial } from "./entitlement";
import { entitlementCounts, numberEntitlementRefusal } from "./number-entitlement";
import { capHitAlert, connectorNumberDailyCap, israelHour, lockAndCountRecentPurchases, purchaseAlert } from "./number-cap";
import { defaultConnectorLimits } from "./limits";
import { loadConnectorsPage } from "./page";
import {
  alertReleaseFailed,
  numberClaimDeps,
  PENDING_STALE_AFTER_MS,
  releaseClaim,
  unattachedClaimCount,
  UNATTACHED_RELEASE_AFTER_MS,
} from "./number-claims";
import { COUNTRY_E164_PREFIX, connectorNumberCountry } from "./numbers-switch";
import { isConnectorUuid } from "./validate";
import { attachClaimedNumber, claimTarget, connectorSlotsUsed, type ConnectorActor, type WriteOutcome } from "./write";

/** The attach step, swappable by the tests (production never reassigns it). */
export const claimAttachDeps = { attach: attachClaimedNumber };

type Refused = Extract<WriteOutcome, { ok: false }>;
const no = (status: Refused["status"] | 502, body: Refused["body"]) => ({ ok: false as const, status, body });
export type NumbersOutcome = { ok: true; status: 200 | 201; body: Record<string, unknown> } | ReturnType<typeof no>;

const E164_RE = /^\+[1-9]\d{7,14}$/;
const MAX_EXCLUDE = 50;
const SEARCH_SIZE = 20;

export const PROPOSE_RATE = { windowMs: 10 * 60_000, perAccount: 60, global: 2000 };
export const CLAIM_RATE = { windowMs: 60 * 60_000, perAccount: 10, global: 200 };

const source = (a: ConnectorActor) => (a.viaAsUserId ? ("admin" as const) : ("web" as const));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** Whether `kind` could sell this E.164 in this country. */
function sellable(kind: ProviderKind, country: string, e164: string): boolean {
  if (!E164_RE.test(e164)) return false;
  return kind === "dry" ? isDryNumber(e164) : e164.startsWith(COUNTRY_E164_PREFIX[country] ?? "\u0000");
}

async function rateLimited(bucket: string, accountId: string, rule: typeof CLAIM_RATE): Promise<NumbersOutcome | null> {
  const rl = await consumeRateLimit({ bucket, accountId, ...rule });
  return rl.ok ? null : no(429, { error: "rate_limited", scope: rl.scope, retryAfterSec: rl.retryAfterSec });
}

// ── GET …/numbers/propose ───────────────────────────────────────────────

/** ?country=IL[&exclude=+972…,+972…] → { number: { e164, label? } | null }. Never buys. */
export async function proposeNumber(a: ConnectorActor, kind: ProviderKind, q: { country: string | null; exclude: string | null }): Promise<NumbersOutcome> {
  const country = connectorNumberCountry(q.country);
  if (!country) return no(400, { error: "country_unavailable" });
  const exclude = new Set(
    (q.exclude ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => E164_RE.test(s))
      .slice(0, MAX_EXCLUDE),
  );
  const [account] = await db.select({ id: users.id }).from(users).where(eq(users.id, a.userId)).limit(1);
  if (!account) return no(404, { error: "not_found" });
  const limited = await rateLimited("connector_number_propose", a.userId, PROPOSE_RATE);
  if (limited) return limited;
  let found;
  try {
    const provider = await numberClaimDeps.provider(kind);
    found = await provider.search({ countryCode: country, limit: SEARCH_SIZE });
  } catch (e) {
    await logEvent({
      source: source(a),
      event: "connector_number_search_failed",
      message: "Recherche de numéro échouée",
      level: "error",
      userId: a.userId,
      metadata: { country, provider: kind, error: errText(e) },
    });
    return no(502, { error: "search_failed" });
  }
  const candidates = found.filter((n) => sellable(kind, country, n.e164) && !exclude.has(n.e164));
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
  const pick = candidates.find((n) => !taken.has(n.e164)) ?? null;
  return { ok: true, status: 200, body: { number: pick ? { e164: pick.e164, ...(pick.label ? { label: pick.label } : {}) } : null } };
}

// ── POST …/numbers/claim ────────────────────────────────────────────────

export type ClaimInput = { e164: string; country: string; idempotencyKey: string; connectorId: string };

/** The body → the input, or a 400 (country_unavailable first: FR is refused as such). */
export function parseClaim(body: unknown): { ok: true; value: ClaimInput } | { ok: false; outcome: NumbersOutcome } {
  const b = (typeof body === "object" && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const country = connectorNumberCountry(b.country);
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
    },
  };
}

/**
 * Whether this connector may receive the claimed number, in order: missing,
 * another user's, or soft-deleted → 404 not_found (never an oracle on
 * another account's ids); its site ≠ the claimer's → 409 number_wrong_site
 * (a vox number never serves a reception account, or the reverse; a
 * connector's site is its owner's users.site, so this is defence in depth
 * behind the ownership check); already numbered → 409 connector_has_number.
 * Pure.
 */
export function attachTargetRefusal(
  c: { userId: string; ownerSite: string; deletedAt: Date | null; phoneNumberId: string | null } | null,
  claimer: { userId: string; site: string },
): NumbersOutcome | null {
  if (!c || c.userId !== claimer.userId || c.deletedAt !== null) return no(404, { error: "not_found" });
  if (c.ownerSite !== claimer.site) return no(409, { error: "number_wrong_site" });
  if (c.phoneNumberId !== null) return no(409, { error: "connector_has_number" });
  return null;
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
  if (c.status === "pending") return no(409, { error: "claim_in_progress" });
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
  if (!sellable(kind, input.country, input.e164)) return no(400, { error: "invalid_body", fields: ["e164"] });
  const [prior] = await findKey(db, a.userId, input.idempotencyKey);
  if (prior) return replay(prior, input.connectorId);
  const limited = await rateLimited("connector_number_claim", a.userId, CLAIM_RATE);
  if (limited) return limited;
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
        .select({ subscriptionStatus: users.subscriptionStatus, role: users.role, site: users.site, trialEndsAt: users.trialEndsAt, products: users.products })
        .from(users)
        .where(eq(users.id, a.userId))
        .for("update");
      if (!account) throw new Stop(no(404, { error: "not_found" }));
      // SITE10: a leads account never gets a number (an inbound route), before anything else is read.
      if (numberRouteRefused(account.site)) throw new Stop(no(409, { error: "wrong_site" }));
      [again] = await findKey(tx, a.userId, input.idempotencyKey);
      if (again) return;
      if (account.role !== "admin" && !["active", "trialing"].includes(account.subscriptionStatus)) {
        throw new Stop(no(409, { error: "account_inactive" }));
      }
      const target = await claimTarget(tx, input.connectorId);
      const refusal = attachTargetRefusal(target, { userId: a.userId, site: account.site });
      if (refusal) throw new Stop(refusal);
      const [inFlight] = await tx
        .select({ id: connectorNumberClaims.id })
        .from(connectorNumberClaims)
        .where(and(eq(connectorNumberClaims.userId, a.userId), eq(connectorNumberClaims.status, "pending"), claimForConnectorWhere(input.connectorId)))
        .limit(1);
      if (inFlight) throw new Stop(no(409, { error: "claim_in_progress" }));
      // The target connector already holds its slot (B4's create counted it):
      // count the OTHERS, as B5 counts the slots used before a new number.
      const others = (await connectorSlotsUsed(tx, a.userId)) - 1 + (await unattachedClaimCount(tx, a.userId));
      const can = canAddConnector(account, others, limits);
      if (!can.ok) throw new Stop(no(409, { error: can.reason! }));
      // Paid extras (a 2nd number on a paid account) are B6: never bought here.
      // An ADMIN account is internal (the real purchase test): past the first
      // only where canAddConnector already let it (PRODUCT_ORDERS admin / on,
      // and the paid limit).
      if (!connectorsInTrial(account) && others >= 1 && account.role !== "admin") {
        throw new Stop(no(409, { error: "extra_number_unavailable" }));
      }
      // THE NUMBER ENTITLEMENT (lib/connectors/number-entitlement.ts), still
      // under the account lock: a paid connect plan with room, or a running
      // trial that never reached a purchase. A twin claim of this account
      // waits on the lock, then counts this one's "pending" row.
      const entitlement = numberEntitlementRefusal(account, await entitlementCounts(tx, a.userId));
      if (entitlement) throw new Stop(no(409, { error: entitlement }));
      const [taken] = await tx.select({ id: phoneNumbers.id }).from(phoneNumbers).where(eq(phoneNumbers.phoneNumber, input.e164)).limit(1);
      if (taken) throw new Stop(no(409, { error: "number_taken" }));
      // The global daily cap, LAST before the pending row (every other refusal
      // keeps its own reason). The advisory lock is held until this
      // transaction commits the pending row: a racing claim counts it.
      const recent = await lockAndCountRecentPurchases(tx);
      if (recent >= cap && account.role !== "admin") {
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
      if (capHit) await safeAlert(capHitAlert({ hour: israelHour(), count: capHit.count, cap, accountId: a.userId, site: capHit.site }));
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

  if (!result.ok) {
    await db
      .update(connectorNumberClaims)
      .set({ status: "failed", updatedAt: new Date(), ...(result.stage === "rollback" ? { twilioSid: result.purchased.sid } : {}) })
      .where(eq(connectorNumberClaims.id, claimId));
    await logEvent({
      source: source(a),
      event: result.stage === "purchase" ? "connector_number_purchase_failed" : "connector_number_rollback",
      message: result.stage === "purchase" ? "Achat du numéro échoué" : "Achat du numéro annulé (numéro libéré)",
      level: "error",
      userId: a.userId,
      metadata: {
        claimId,
        connectorId: input.connectorId,
        provider: kind,
        error: result.error.slice(0, 200),
        ...(result.stage === "rollback" ? { released: result.released } : {}),
      },
    });
    if (result.stage === "rollback" && !result.released) {
      await alertReleaseFailed(claimId, "A connector number purchase was rolled back but its release failed.");
    }
    return no(502, { error: "purchase_failed" });
  }
  await logEvent({
    source: source(a),
    event: "connector_number_claimed",
    message: "Numéro de connecteur pris et rattaché à son connecteur",
    userId: a.userId,
    metadata: { claimId, connectorId: input.connectorId, phoneNumberId: result.value, provider: kind, country: input.country },
  });
  if (watched) {
    await safeAlert(
      purchaseAlert({ claimId, accountId: a.userId, site: watched.site, plan: watched.plan, country: input.country, e164: result.purchased.phoneNumber, count: watched.count, cap }),
    );
  }
  return claimed(a.userId, { phoneNumberId: result.value, e164: result.purchased.phoneNumber, connectorId: input.connectorId });
}

// ── The cleanup ─────────────────────────────────────────────────────────

export type CleanupSummary = { settledPending: number; failedPending: number; queued: number; goneMarked: number; released: number; releaseFailed: number };

/** The cleanup's audit line for one claim: its id and its connector, nothing else. */
const cleanupLog = (c: { id: string; userId: string; connectorId: string | null; idempotencyKey: string }, event: string, message: string) =>
  logEvent({ source: "web", event, message, userId: c.userId, metadata: { claimId: c.id, connectorId: claimConnectorId(c) } });

export async function runConnectorNumberCleanup(now: Date = new Date()): Promise<CleanupSummary> {
  const out: CleanupSummary = { settledPending: 0, failedPending: 0, queued: 0, goneMarked: 0, released: 0, releaseFailed: 0 };
  const C = connectorNumberClaims;

  // Pending past 1 h: a crashed claim request.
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
      await db.update(C).set({ status: "failed", updatedAt: now }).where(and(eq(C.id, c.id), eq(C.status, "pending")));
      await alertReleaseFailed(c.id, "A connector number claim never finished (pending past 1 h, no number row): check at the provider that nothing was bought.");
      out.failedPending++;
      await cleanupLog(c, "connector_number_pending_failed", "Prise de numéro interrompue : échouée (aucun numéro)");
    }
  }

  // Active whose phone_numbers row is gone: released elsewhere (account deletion / trial release).
  const gone = await db
    .update(C)
    .set({ status: "released", releasedAt: now, updatedAt: now })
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
  return out;
}

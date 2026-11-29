// Connector numbers (B5): propose one number, claim it (explicit, idempotent),
// and the cleanup. SERVER-ONLY. The routes (app/api/dashboard/connectors/
// numbers/*) gate first (lib/connectors/numbers-gate.ts: CONNECTOR_NUMBERS,
// then CONNECTORS_WRITE); `kind` is the provider the switch picked for this
// session (dry = the fake, twilio = real money).
//
// Search ≠ buy: propose only searches. A purchase only ever happens in
// claimNumber, on an explicit request carrying a client idempotency key.
//
// Claim, in order:
//   1. the body: country in CONNECTOR_NUMBER_COUNTRIES (else 400
//      country_unavailable), an E.164 the provider could sell for it (real:
//      the country's prefix; dry: a +1555 mock), a UUID idempotencyKey;
//   2. the key already used by this account → the SAME result, no purchase
//      (active → the same 201; pending → 409 claim_in_progress, retry; failed
//      → the same 502 purchase_failed; releasing / released → 409 claim_released);
//   3. per-account rate limit;
//   4. under the account lock (users row FOR UPDATE): the key again (a
//      concurrent replay), the account active (active / trialing, or an
//      admin), the slots: live connectors + the pending legacy card + claims
//      not attached yet. Trial: 1 (B1 limits, trial_limit). Paid: the FIRST
//      is included; beyond it, canAddConnector's codes (max_reached /
//      orders_closed), and with orders open 409 extra_number_unavailable
//      (paid extras are B6), except on an ADMIN account (internal tests). The number not already in phone_numbers (409
//      number_taken). Then the claim row "pending" is committed: a concurrent
//      claim now sees the slot taken (one wins);
//   5. the purchase via lib/phone/provision.ts (buy → LiveKit → the
//      phone_numbers row + the claim "active", in ONE transaction); any
//      failure after the purchase releases the number (and its trunk entry):
//      no row, the claim "failed", 502 purchase_failed;
//   6. → 201 { phoneNumberId, e164 }. The connector is then created on it by
//      B4's POST (phoneNumberId).
//
// The cleanup (runConnectorNumberCleanup, cron app/api/cron/connector-numbers):
//   - pending older than 1 h (a crashed request): its row exists → active,
//     else → failed + one admin alert (claim id only: check the provider);
//   - active, older than 24 h, attached to no live connector → releasing,
//     under the account lock (a concurrent attach can't slip in);
//   - active whose phone_numbers row is gone (the account deleted / its
//     trial numbers released by lib/release-user.ts) → released;
//   - releasing → releaseClaim again (the retry).

import { and, eq, inArray, lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { connectorNumberClaims, phoneNumbers, users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import type { ProviderKind } from "@/lib/phone/provider";
import { isDryNumber } from "@/lib/phone/dry-provider";
import { provisionNumber } from "@/lib/phone/provision";
import { getCatalogueRow } from "@/lib/products";
import { consumeRateLimit } from "@/lib/rate-limit-db";

import { canAddConnector, connectorsInTrial } from "./entitlement";
import { defaultConnectorLimits } from "./limits";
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
import { connectorSlotsUsed, type ConnectorActor, type WriteOutcome } from "./write";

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

export type ClaimInput = { e164: string; country: string; idempotencyKey: string };

/** The body → the input, or a 400 (country_unavailable first: FR is refused as such). */
export function parseClaim(body: unknown): { ok: true; value: ClaimInput } | { ok: false; outcome: NumbersOutcome } {
  const b = (typeof body === "object" && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const country = connectorNumberCountry(b.country);
  if (typeof b.country === "string" && !country) return { ok: false, outcome: no(400, { error: "country_unavailable" }) };
  const bad: string[] = [];
  if (!country) bad.push("country");
  if (typeof b.e164 !== "string" || !E164_RE.test(b.e164)) bad.push("e164");
  if (!isConnectorUuid(b.idempotencyKey)) bad.push("idempotencyKey");
  if (bad.length) return { ok: false, outcome: no(400, { error: "invalid_body", fields: bad }) };
  return { ok: true, value: { e164: b.e164 as string, country: country!, idempotencyKey: (b.idempotencyKey as string).toLowerCase() } };
}

const claimed = (c: { phoneNumberId: string | null; e164: string }): NumbersOutcome => ({
  ok: true,
  status: 201,
  body: { phoneNumberId: c.phoneNumberId, e164: c.e164 },
});

/** The result an already-used key gives back (no purchase). */
function replay(c: typeof connectorNumberClaims.$inferSelect): NumbersOutcome {
  if (c.status === "active" && c.phoneNumberId) return claimed(c);
  if (c.status === "pending") return no(409, { error: "claim_in_progress" });
  if (c.status === "failed") return no(502, { error: "purchase_failed" });
  return no(409, { error: "claim_released" });
}

const findKey = (r: Pick<typeof db, "select">, userId: string, key: string) =>
  r
    .select()
    .from(connectorNumberClaims)
    .where(and(eq(connectorNumberClaims.userId, userId), eq(connectorNumberClaims.idempotencyKey, key)))
    .limit(1);

class Stop extends Error {
  constructor(readonly outcome: NumbersOutcome) {
    super("stop");
  }
}

export async function claimNumber(a: ConnectorActor, kind: ProviderKind, input: ClaimInput): Promise<NumbersOutcome> {
  if (!sellable(kind, input.country, input.e164)) return no(400, { error: "invalid_body", fields: ["e164"] });
  const [prior] = await findKey(db, a.userId, input.idempotencyKey);
  if (prior) return replay(prior);
  const limited = await rateLimited("connector_number_claim", a.userId, CLAIM_RATE);
  if (limited) return limited;
  const catalogue = await getCatalogueRow();
  const limits = catalogue.connectorLimits ?? defaultConnectorLimits();

  // 4. Under the account lock: the key, the account, the slots, the number; then "pending".
  let claimId = "";
  try {
    await db.transaction(async (tx) => {
      const [account] = await tx
        .select({ subscriptionStatus: users.subscriptionStatus, role: users.role, site: users.site })
        .from(users)
        .where(eq(users.id, a.userId))
        .for("update");
      if (!account) throw new Stop(no(404, { error: "not_found" }));
      const [again] = await findKey(tx, a.userId, input.idempotencyKey);
      if (again) throw new Stop(replay(again));
      if (account.role !== "admin" && !["active", "trialing"].includes(account.subscriptionStatus)) {
        throw new Stop(no(409, { error: "account_inactive" }));
      }
      const slots = (await connectorSlotsUsed(tx, a.userId)) + (await unattachedClaimCount(tx, a.userId));
      const can = canAddConnector(account, slots, limits);
      if (!can.ok) throw new Stop(no(409, { error: can.reason! }));
      // Paid extras (a 2nd number on a paid account) are B6: never bought here.
      // An ADMIN account is internal (the real purchase test): past the first
      // only where canAddConnector already let it (PRODUCT_ORDERS admin / on,
      // and the paid limit).
      if (!connectorsInTrial(account) && slots >= 1 && account.role !== "admin") {
        throw new Stop(no(409, { error: "extra_number_unavailable" }));
      }
      const [taken] = await tx.select({ id: phoneNumbers.id }).from(phoneNumbers).where(eq(phoneNumbers.phoneNumber, input.e164)).limit(1);
      if (taken) throw new Stop(no(409, { error: "number_taken" }));
      const [row] = await tx
        .insert(connectorNumberClaims)
        .values({
          userId: a.userId,
          site: account.site,
          idempotencyKey: input.idempotencyKey,
          e164: input.e164,
          countryCode: input.country,
          provider: kind,
          status: "pending",
        })
        .returning({ id: connectorNumberClaims.id });
      claimId = row.id;
    });
  } catch (e) {
    if (e instanceof Stop) return e.outcome;
    throw e;
  }

  // 5. The purchase (no DB lock held during the provider calls).
  const provider = await numberClaimDeps.provider(kind);
  const result = await provisionNumber({
    provider,
    phoneNumber: input.e164,
    friendlyName: `connector claim ${claimId}`,
    rollbackTrunk: true,
    onReleaseError: () => undefined,
    persist: async (purchased) =>
      db.transaction(async (tx) => {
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
      metadata: { claimId, provider: kind, error: result.error.slice(0, 200), ...(result.stage === "rollback" ? { released: result.released } : {}) },
    });
    if (result.stage === "rollback" && !result.released) {
      await alertReleaseFailed(claimId, "A connector number purchase was rolled back but its release failed.");
    }
    return no(502, { error: "purchase_failed" });
  }
  await logEvent({
    source: source(a),
    event: "connector_number_claimed",
    message: "Numéro de connecteur pris",
    userId: a.userId,
    metadata: { claimId, phoneNumberId: result.value, provider: kind, country: input.country },
  });
  return claimed({ phoneNumberId: result.value, e164: result.purchased.phoneNumber });
}

// ── The cleanup ─────────────────────────────────────────────────────────

export type CleanupSummary = { settledPending: number; failedPending: number; queued: number; goneMarked: number; released: number; releaseFailed: number };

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
    } else {
      await db.update(C).set({ status: "failed", updatedAt: now }).where(and(eq(C.id, c.id), eq(C.status, "pending")));
      await alertReleaseFailed(c.id, "A connector number claim never finished (pending past 1 h, no number row): check at the provider that nothing was bought.");
      out.failedPending++;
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
    .select({ id: C.id, userId: C.userId })
    .from(C)
    .where(and(eq(C.status, "active"), lt(C.createdAt, new Date(now.getTime() - UNATTACHED_RELEASE_AFTER_MS))));
  for (const c of old) {
    await db.transaction(async (tx) => {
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
      out.queued += r.length;
    });
  }

  // Releasing (just queued, or a failed release on delete): release / retry.
  const releasing = await db.select({ id: C.id }).from(C).where(eq(C.status, "releasing"));
  for (const c of releasing) {
    if ((await releaseClaim(c.id)) === "released") out.released++;
    else out.releaseFailed++;
  }
  return out;
}

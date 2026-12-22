// The real effects of lib/expired-numbers.ts, as ONE mutable object: the DB
// suite swaps the sender, the clock and the gates; production never does.
// SERVER-ONLY.
//
// THE RELEASE (release below) goes through releaseAccountClaims, the path of an
// ended trial: the account row is locked, `stillDue` re-reads everything on that
// lock, the claims flip to "releasing" and the numbers leave their agents, then
// each number is released at the provider and on the phone line; a failure is
// retried hourly by the connector-numbers cleanup, with its admin alert. The
// order activation (lib/order-activation.ts, and the legacy callback's UPDATE)
// takes the same account lock, so a payment is either seen here (nothing is
// released) or comes after.
import { and, eq, gt, isNotNull, sql } from "drizzle-orm";

import { alertAdmins } from "@/lib/alerts";
import { releaseAccountClaims } from "@/lib/connectors/number-claims";
import { db } from "@/lib/db";
import { connectorNumberClaims, events, expiredNumberReleases, paymentOrders, phoneNumbers, users } from "@/lib/db/schema";
import { sendExpiredNumberEmail } from "@/lib/email";
import { EXPIRED_STATUS } from "@/lib/expired-grace";
import {
  expiredNumbersMode,
  freeAccessRemovalNotice,
  HEBREW_WARNING_REVIEWED,
  LOST_PAYMENT_FIX_BUILT,
  promisedReleaseAt,
  releaseBlockers,
  SEND_RETRY_AFTER_MS,
  warningDueAt,
  type ExpiredHolder,
  type ExpiredNumbersDeps,
} from "@/lib/expired-numbers";
import { logEvent } from "@/lib/logger";
import { parseVoxOrderSelection } from "@/lib/order-lines";
import { productOrdersMode } from "@/lib/product-orders-switch";
import { publicAppOrigin, reminderBillingUrl, reminderLocale } from "@/lib/renewal-reminder";
import { accountSite } from "@/lib/site-url";
import { notTryAccount } from "@/lib/voice-try/predicate";

type Reader = Pick<typeof db, "select">;

/** paid_until as this module keys it: a JS date, so whole milliseconds. */
const sameInstant = (a: Date | null, b: Date): boolean => !!a && a.getTime() === b.getTime();

const holderWhere = and(eq(users.subscriptionStatus, EXPIRED_STATUS), sql`${users.role} IS DISTINCT FROM 'admin'`, notTryAccount(users.id));

const activeClaims = sql<number>`(SELECT count(*)::int FROM ${connectorNumberClaims} WHERE ${connectorNumberClaims.userId} = ${users.id} AND ${connectorNumberClaims.status} = 'active')`;
const anyNumbers = sql<number>`(SELECT count(*)::int FROM ${phoneNumbers} WHERE ${phoneNumbers.userId} = ${users.id})`;

async function listHolders(): Promise<ExpiredHolder[]> {
  const rows = await db
    .select({
      id: users.id,
      site: users.site,
      paidUntil: users.paidUntil,
      claims: activeClaims,
      any: anyNumbers,
      warnedAt: expiredNumberReleases.warnedAt,
      releaseAt: expiredNumberReleases.releaseAt,
    })
    .from(users)
    .leftJoin(
      expiredNumberReleases,
      and(eq(expiredNumberReleases.userId, users.id), sql`${expiredNumberReleases.periodEnd} = date_trunc('milliseconds', ${users.paidUntil})`),
    )
    .where(holderWhere);
  return rows
    .map(({ claims, any, ...r }) => ({ ...r, site: accountSite(r.site), numbers: Number(accountSite(r.site) === "vox" ? claims : any) }))
    .filter((r) => r.numbers > 0);
}

/** The account's row for this period, or null when it is no longer expired on it. */
async function stillExpired(r: Reader, userId: string, paidUntil: Date) {
  const [u] = await r
    .select({ email: users.email, locale: users.locale, site: users.site, paidUntil: users.paidUntil, lockedUntil: users.deletionLockedUntil })
    .from(users)
    .where(and(eq(users.id, userId), holderWhere))
    .limit(1);
  return u && accountSite(u.site) === "vox" && sameInstant(u.paidUntil, paidUntil) ? u : null;
}

/** A payment that can still be activated: a pending order not expired yet, or the 2 h lock a checkout sets. */
async function paymentInProgress(r: Reader, userId: string, lockedUntil: Date | null, now: Date): Promise<boolean> {
  if (lockedUntil && lockedUntil.getTime() > now.getTime()) return true;
  const [o] = await r
    .select({ id: paymentOrders.id })
    .from(paymentOrders)
    .where(and(eq(paymentOrders.userId, userId), eq(paymentOrders.status, "pending"), gt(paymentOrders.expiresAt, now)))
    .limit(1);
  return !!o;
}

/** This period ended because an admin removed the free access (its audit event, written right after paid_until). */
export async function endedByAdmin(userId: string, paidUntil: Date): Promise<boolean> {
  const [e] = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.event, "admin_subscription_set"),
        sql`${events.metadata}->>'targetUserId' = ${userId}`,
        sql`${events.metadata}->'changed' @> '["free_unlimited=off"]'::jsonb`,
        sql`${events.createdAt} BETWEEN ${paidUntil.toISOString()}::timestamptz - interval '1 minute' AND ${paidUntil.toISOString()}::timestamptz + interval '5 minutes'`,
      ),
    )
    .limit(1);
  return !!e;
}

export const expiredNumbersDeps: ExpiredNumbersDeps = {
  mode: () => expiredNumbersMode(),
  gates: () => ({
    // A vox account can really pay: orders open to everyone, and Connect on sale.
    ordersOpen: productOrdersMode() === "on" && parseVoxOrderSelection({ base: "connect", addons: [] }, process.env).ok,
    lostPaymentFixed: LOST_PAYMENT_FIX_BUILT,
    hebrewReviewed: HEBREW_WARNING_REVIEWED,
  }),
  now: () => new Date(),
  listHolders,
  claimSend: async ({ userId, paidUntil, now }) => {
    const E = expiredNumberReleases;
    const [row] = await db
      .insert(E)
      .values({ userId, periodEnd: paidUntil, firstTriedAt: now, lastTriedAt: now })
      .onConflictDoUpdate({
        target: [E.userId, E.periodEnd],
        set: { lastTriedAt: now },
        setWhere: sql`${E.warnedAt} IS NULL AND ${E.lastTriedAt} <= ${new Date(now.getTime() - SEND_RETRY_AFTER_MS).toISOString()}::timestamptz`,
      })
      .returning({ firstTriedAt: E.firstTriedAt });
    return row ?? null;
  },
  mailFor: async ({ userId, paidUntil, now }) => {
    const u = await stillExpired(db, userId, paidUntil);
    if (!u || (await paymentInProgress(db, userId, u.lockedUntil, now))) return null;
    const claims = await db
      .select({ e164: connectorNumberClaims.e164 })
      .from(connectorNumberClaims)
      .where(and(eq(connectorNumberClaims.userId, userId), eq(connectorNumberClaims.status, "active")))
      .orderBy(connectorNumberClaims.createdAt, connectorNumberClaims.id);
    if (claims.length === 0) return null;
    return { email: u.email, locale: u.locale, site: u.site, numbers: claims.map((c) => c.e164), paidUntil, freeAccess: await endedByAdmin(userId, paidUntil) };
  },
  send: async (m) => {
    // No address: nobody can be warned. A failed send, so the admins hear of it.
    if (!m.email.trim()) return { ok: false };
    const site = accountSite(m.site);
    const locale = reminderLocale(m.locale);
    return sendExpiredNumberEmail(m.email, site, {
      locale,
      numbers: m.numbers,
      paidUntil: m.paidUntil,
      releaseAt: m.releaseAt,
      freeAccess: m.freeAccess,
      link: reminderBillingUrl(site, locale, publicAppOrigin(site)),
    });
  },
  recordWarned: async ({ userId, paidUntil, warnedAt, releaseAt }) => {
    await db
      .update(expiredNumberReleases)
      .set({ warnedAt, releaseAt })
      .where(and(eq(expiredNumberReleases.userId, userId), eq(expiredNumberReleases.periodEnd, paidUntil)));
  },
  release: async ({ userId, paidUntil, now }) => {
    const E = expiredNumberReleases;
    const key = and(eq(E.userId, userId), eq(E.periodEnd, paidUntil));
    const r = await releaseAccountClaims(userId, "subscription_expired", async (tx) => {
      const u = await stillExpired(tx, userId, paidUntil);
      if (!u || (await paymentInProgress(tx, userId, u.lockedUntil, now))) return false;
      const [row] = await tx
        .select({ warnedAt: E.warnedAt, releaseAt: E.releaseAt })
        .from(E)
        .where(and(key, isNotNull(E.warnedAt)))
        .limit(1);
      if (!row?.warnedAt || !row.releaseAt || row.releaseAt.getTime() > now.getTime()) return false;
      // Never earlier than the rule, whatever the row says (a hand-edited row).
      return promisedReleaseAt(paidUntil, row.warnedAt).getTime() <= now.getTime() && warningDueAt(paidUntil).getTime() <= now.getTime();
    });
    if (r.released + r.failed > 0) await db.update(E).set({ releasedAt: now }).where(key);
    return { released: r.released, failed: r.failed };
  },
  alertSendFailing: ({ userId, paidUntil }) =>
    alertAdmins({
      key: `expired_number_warning_failing:${userId}:${paidUntil.toISOString()}`,
      subject: "Expired numbers: a customer cannot be warned",
      body: `Account ${userId}: the e-mail announcing the release of its numbers has failed for more than 24 h. Nothing is released until it is accepted; the hourly run keeps trying. Check the account's address and our e-mail provider.`,
      dedupMs: 7 * 24 * 3_600_000,
      severity: "warning",
    }),
  // Audit row (lib/events/audit-events.ts): the customer was told, and the date promised.
  logWarned: ({ userId, paidUntil, releaseAt }) =>
    logEvent({
      source: "email",
      event: "expired_number_warning_sent",
      message: "expired_number_warning_sent",
      userId,
      metadata: { periodEnd: paidUntil.toISOString(), releaseAt: releaseAt.toISOString() },
    }),
  logWarnFailed: ({ userId, errorClass }) =>
    logEvent({ source: "email", event: "expired_number_warning_failed", message: "expired_number_warning_failed", level: "warn", userId, metadata: { errorClass } }),
  line: (s) => console.log(s),
};

/** The admin page's sentence before a free access is removed (a vox account holding numbers), else null. Fail-open: null. */
export async function freeAccessRemovalNoticeFor(userId: string, site: string): Promise<string | null> {
  if (site !== "vox") return null;
  try {
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(connectorNumberClaims)
      .where(and(eq(connectorNumberClaims.userId, userId), eq(connectorNumberClaims.status, "active")));
    const d = expiredNumbersDeps;
    return freeAccessRemovalNotice({ numbers: Number(r?.n ?? 0), now: d.now(), active: d.mode() === "on" && releaseBlockers(d.gates()).length === 0 });
  } catch {
    return null;
  }
}

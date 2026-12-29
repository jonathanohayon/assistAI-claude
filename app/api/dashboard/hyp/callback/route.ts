import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { nextPaidUntil, validateHypReturn } from "@/lib/billing-activation";
import type { Period } from "@/lib/billing-pricing";
import { db } from "@/lib/db";
import { databaseFault } from "@/lib/db/fault";
import { paymentOrders, users } from "@/lib/db/schema";
import { sendSubscriptionConfirmationEmail } from "@/lib/email";
import { auditCode } from "@/lib/events/audit-events";
import { askProvider, extractCardFromVerify } from "@/lib/hyp";
import { logEvent } from "@/lib/logger";
import { accountBillingPathLocalized, SIGNED_OUT_PAYMENT, signedOutPaymentPath } from "@/lib/site-paths";
import { resolveSite } from "@/lib/site-resolve";
import { accountSite } from "@/lib/site-url";
import { activateProductsOrder } from "@/lib/order-activation";
import { alertRefusedPayment, alertSecondPayment, answerToKeep, closeWithoutAccount, lockAccountThenOrder, markOrderFailed } from "@/lib/payment-return";
import { PAYMENT_BEING_CHECKED, PAYMENT_UNDER_REVIEW, reportPaymentNotSaved, reportPaymentNotConfirmed, retryPassingFault, transactionAlreadyUsed } from "@/lib/payment-save";
import { isUuid } from "@/lib/uuid";
import { HYP_CCODE_SUCCESS, reportPaymentForDeletedAccount } from "@/lib/payment-deleted-account";

export const dynamic = "force-dynamic";

// HYP redirige le navigateur ici (GET) après le paiement. On vérifie la
// signature/montant côté serveur, on active l'abonnement de façon idempotente
// (re-select FOR UPDATE + garde unique sur hyp_transaction_id), puis on
// redirige vers la page billing avec un flag de statut.
export async function GET(req: NextRequest) {
  const seen: Seen = { asked: false, confirmed: false };
  try {
    return await handleReturn(req, seen);
  } catch (e) {
    // What the provider says decides the answer; it is asked here when it
    // was not yet.
    const { code } = databaseFault(e);
    const url = new URL(req.url);
    const orderId = url.searchParams.get("Order") ?? "";
    const locale = localeOf(Object.fromEntries(url.searchParams.entries()));
    const billing = (q: string) => breakOut(accountBillingPathLocalized(resolveSite(req.headers).site, locale) + q);
    if (!seen.asked) {
      const verify = await askProvider(url.search);
      if (!verify?.ok && saysPaid(url.searchParams.get("CCode"))) {
        await reportPaymentNotConfirmed(orderId, verify ? "not_authentic" : "no_answer");
        return billing(PAYMENT_UNDER_REVIEW);
      }
      if (verify?.ok && (!verify.raw.Order || verify.raw.Order === orderId)) Object.assign(seen, { confirmed: true, amount: verify.raw.Amount });
    }
    // A closed code.
    if (!seen.confirmed) throw new Error(`payment return failed (${code})`);
    await reportPaymentNotSaved(orderId, seen.amount, code);
    return billing(`${PAYMENT_BEING_CHECKED}&order=${orderId}`);
  }
}

/** What this return knows so far: the provider was asked; it confirmed the payment of THIS order. */
type Seen = { asked: boolean; confirmed: boolean; amount?: string };

/** The return itself says « paid »: a claim, until the provider confirms it. */
const saysPaid = (ccode: string | null | undefined): boolean => ccode === HYP_CCODE_SUCCESS;

function localeOf(params: Record<string, string>): string {
  // Whitelist stricte de la locale : elle est interpolée dans l'URL de
  // redirection, donc une valeur arbitraire (ex: "//evil.com") serait un
  // open-redirect. On retombe sur "fr" si la valeur n'est pas connue.
  const rawLocale = params.locale || "fr";
  return ["fr", "he", "en"].includes(rawLocale) ? rawLocale : "fr";
}

function breakOut(target: string) {
  const html =
    '<!doctype html><html><head><meta charset="utf-8"></head><body><script>' +
    "var t=" +
    JSON.stringify(target) +
    ";try{(window.top||window).location.replace(t);}catch(e){window.location.replace(t);}" +
    "</script></body></html>";
  return new NextResponse(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

async function handleReturn(req: NextRequest, seen: Seen): Promise<NextResponse> {
  const url = new URL(req.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const locale = localeOf(params);

  // Le paiement tourne dans une iframe (popup sur le dashboard). Au retour HYP
  // on est donc DANS l'iframe : on renvoie une mini-page qui casse vers le
  // top-level (window.top, même origine = autorisé) pour que la page parente
  // navigue. Hors iframe window.top === window → fonctionne aussi en direct.
  // The return lands on the billing page of the site this request is for
  // (resolveSite: real Host or the vox relay). The HYP return URL is built on
  // the account's own site (lib/payment-base.ts), so this is the payer's
  // site: reception → /<locale>/dashboard/billing (as before), vox → its own
  // billing page (lib/site-paths.ts).
  const site = resolveSite(req.headers).site;
  const billing = (q: string) => breakOut(accountBillingPathLocalized(site, locale) + q);

  const signedOut = (outcome: Parameters<typeof signedOutPaymentPath>[2]) => breakOut(signedOutPaymentPath(site, locale, outcome));

  // Annulation explicite (cancelUrl de HYP) — pas de paiement à vérifier.
  if (params.cancelled === "1") return billing("?payment=cancelled");

  const orderId = params.Order;
  // A crafted Order that is not a uuid never reaches the DB (the uuid column
  // would throw → a 500): it is an unknown order, today's plain failed return.
  if (!orderId || !isUuid(orderId)) return billing("?payment=failed");

  const [row] = await retryPassingFault(() => db
    .select({
      id: paymentOrders.id,
      userId: paymentOrders.userId,
      planKey: paymentOrders.planKey,
      period: paymentOrders.period,
      currency: paymentOrders.currency,
      coin: paymentOrders.coin,
      expectedAmount: paymentOrders.expectedAmount,
      status: paymentOrders.status,
      expiresAt: paymentOrders.expiresAt,
      products: paymentOrders.products,
    })
    .from(paymentOrders)
    .where(eq(paymentOrders.id, orderId))
    .limit(1));
  if (!row) return billing("?payment=failed");
  // user_id NULL = the account was deleted (migration 0079: the order row
  // outlives it as a payment record). Nothing to activate: never verified
  // nor changed. One admin-only event + one alert per order (a refund may be
  // due; never throws). The visitor has no session any more (a billing page
  // would bounce to sign-in and lose the message): the SIGNED-OUT sign-in
  // page of this site (the same resolveSite as the billing return) and the
  // same whitelisted locale. HYP's redirect announcing success (CCode 0, a
  // claim: not verified) → ?payment=account_gone (the refund sentence); any
  // other or no CCode → ?payment=failed (lib/site-paths.ts).
  if (row.userId === null) {
    await reportPaymentForDeletedAccount(row, params);
    const outcome = params.CCode === HYP_CCODE_SUCCESS ? SIGNED_OUT_PAYMENT.accountGone : SIGNED_OUT_PAYMENT.failed;
    return signedOut(outcome);
  }
  const order = { ...row, userId: row.userId };

  if (order.period !== "monthly" && order.period !== "annual") {
    return billing("?payment=failed");
  }
  const period: Period = order.period;

  seen.asked = true;
  const verify = await askProvider(url.search);
  const now = new Date();

  // Not confirmed by HYP (a declined card, or a return we can't trust): the
  // order keeps its state, so a payment confirmed later still counts.
  if (!verify?.ok) {
    if (order.status === "paid") return billing("?paid=1");
    await logEvent({
      source: "auth",
      event: "subscription_payment_failed",
      message: "subscription_payment_failed",
      level: "warn",
      userId: order.userId,
      metadata: { orderId, ccode: auditCode(verify?.ccode ?? null) },
    });
    // ?payment=failed is for a return that says itself that nothing was paid.
    if (!saysPaid(params.CCode)) return billing("?payment=failed");
    await reportPaymentNotConfirmed(orderId, verify ? "not_authentic" : "no_answer");
    return billing(PAYMENT_UNDER_REVIEW);
  }

  // Défense en profondeur : HYP renvoie l'Order qu'il a réellement validé.
  // S'il diffère de celui qu'on a chargé (depuis le param de query), on
  // refuse — la signature HYP lie déjà l'Order, ceci est une ceinture+bretelles
  // contre un éventuel rejeu inter-commandes.
  // The answer is about another order: this one keeps its state.
  if (verify.raw.Order && verify.raw.Order !== orderId) {
    await logEvent({
      source: "auth",
      event: "subscription_payment_rejected",
      message: "subscription_payment_rejected",
      level: "warn",
      userId: order.userId,
      // Audit row: a closed code, never HYP's echoed value.
      metadata: { orderId, reason: "order_mismatch" },
    });
    await alertRefusedPayment(order, verify.raw, "order_mismatch");
    return billing(PAYMENT_UNDER_REVIEW);
  }

  Object.assign(seen, { confirmed: true, amount: verify.raw.Amount });

  const check = validateHypReturn(
    {
      expectedAmount: order.expectedAmount,
      coin: order.coin,
      status: order.status,
      expiresAt: order.expiresAt,
    },
    verify.raw,
    now,
  );

  if (check.reason === "already_paid") {
    // Idempotent : la commande est déjà payée, rien à refaire. Une AUTRE
    // transaction sur la même commande = un second paiement : alerte.
    await alertSecondPayment(order, verify.raw);
    return billing("?paid=1");
  }

  if (!check.ok) {
    const reason = auditCode((check.reason ?? "unknown").split(":")[0]);
    await markOrderFailed(orderId, verify.raw);
    await logEvent({
      source: "auth",
      event: "subscription_payment_rejected",
      message: "subscription_payment_rejected",
      level: "warn",
      userId: order.userId,
      // Audit row: the closed prefix of validateHypReturn's reason (amount_mismatch, coin_mismatch,
      // bad_status, expired, missing_amount), never the amounts / coin HYP returned.
      metadata: { orderId, reason },
    });
    await alertRefusedPayment(order, verify.raw, reason ?? "unknown");
    return billing(PAYMENT_UNDER_REVIEW);
  }

  // P4: a multi-line order (products NOT NULL) is activated by its own code
  // (lib/order-activation.ts), after the SAME checks above. A legacy order
  // (products NULL) continues below, unchanged.
  if (order.products != null) {
    const outcome = await activateProductsOrder({ order, period, verifyRaw: verify.raw, now, locale });
    return outcome === null ? signedOut(SIGNED_OUT_PAYMENT.accountGone) : billing(outcome);
  }

  const txnId = verify.raw.Id ?? null;

  try {
    const result = await retryPassingFault(() => db.transaction(async (tx) => {
      const locked = await lockAccountThenOrder(tx, order.userId, order.id);
      if (!locked) return "no_account" as const;
      if (locked.status === "paid") return "already" as const;

      const newPaidUntil = nextPaidUntil(locked.paidUntil, now, period);

      // Capture token récurrent + carte masquée si HYP les renvoie (HK=True).
      // Stockage seul — la recharge auto par token reste gated (Phase D).
      const card = extractCardFromVerify(verify.raw);

      await tx
        .update(users)
        .set({
          subscriptionStatus: "active",
          subscriptionPlan: order.planKey,
          subscriptionPeriod: period,
          paidUntil: newPaidUntil,
          // Un paiement réussi réactive le renouvellement (annule un cancel).
          autoRenew: true,
          cancelledAt: null,
          trialEndsAt: null,
          trialWarningSentAt: null,
          deletionLockedUntil: null,
          ...(card.token ? { hypToken: card.token } : {}),
          ...(card.tokenExp ? { hypTokenExp: card.tokenExp } : {}),
          ...(card.last4 ? { cardLast4: card.last4 } : {}),
          ...(card.brand ? { cardBrand: card.brand } : {}),
        })
        .where(eq(users.id, order.userId));

      await tx
        .update(paymentOrders)
        .set({
          status: "paid",
          paidAt: now,
          hypTransactionId: txnId,
          rawResponse: answerToKeep(verify.raw),
        })
        .where(eq(paymentOrders.id, order.id));

      return "paid" as const;
    }));

    if (result === "no_account") {
      await closeWithoutAccount(order, verify.raw);
      return signedOut(SIGNED_OUT_PAYMENT.accountGone);
    }
    if (result === "already") {
      await alertSecondPayment(order, verify.raw);
      return billing("?paid=1");
    }
  } catch (err) {
    if (transactionAlreadyUsed(err)) {
      // La transaction HYP a déjà servi pour une autre commande : replay.
      await logEvent({
        source: "auth",
        event: "subscription_payment_duplicate",
        message: "subscription_payment_duplicate",
        level: "warn",
        userId: order.userId,
        metadata: { orderId, txnId: auditCode(txnId) },
      });
      await alertRefusedPayment(order, verify.raw, "transaction_already_used");
      return billing(PAYMENT_UNDER_REVIEW);
    }
    throw err;
  }

  await logEvent({
    source: "auth",
    event: "subscription_paid",
    message: "subscription_paid",
    userId: order.userId,
    // Audit row (lib/events/audit-events.ts): proof only, it survives the account.
    metadata: {
      orderId: order.id,
      plan: order.planKey,
      period: order.period,
      amount: order.expectedAmount,
      currency: order.currency,
      txnId: auditCode(txnId),
    },
  });

  // Email de confirmation au client — best-effort : ne JAMAIS bloquer le
  // retour (l'abonnement est déjà activé). Locale = langue de la page de paiement.
  try {
    const [u] = await db
      .select({ email: users.email, site: users.site })
      .from(users)
      .where(eq(users.id, order.userId))
      .limit(1);
    if (u?.email) {
      // No personName: users.displayName is the business name, never a
      // greeting (lib/email-greeting.ts).
      const mail = await sendSubscriptionConfirmationEmail(u.email, {
        planKey: order.planKey,
        period,
        amount: order.expectedAmount,
        currency: order.currency,
        locale,
        site: accountSite(u.site),
      });
      if (!mail.ok) {
        await logEvent({
          source: "auth",
          event: "subscription_email_failed",
          message: `Échec envoi email de confirmation : ${mail.error?.slice(0, 200) ?? "?"}`,
          level: "warn",
          userId: order.userId,
          metadata: { error: mail.error },
        });
      }
    }
  } catch (e) {
    await logEvent({
      source: "auth",
      event: "subscription_email_failed",
      message: `Exception envoi email de confirmation (order ${orderId})`,
      level: "warn",
      userId: order.userId,
      metadata: { error: e instanceof Error ? e.message : String(e) },
    });
  }

  return billing("?paid=1");
}

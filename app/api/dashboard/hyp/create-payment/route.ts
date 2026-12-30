import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireSession } from "@/lib/api/auth-guards";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { db } from "@/lib/db";
import { paymentOrders, users } from "@/lib/db/schema";
import {
  CURRENCY_COIN,
  createPaymentUrl,
  currencyForLocale,
  pageLangFor,
} from "@/lib/hyp";
import { alertAdmins } from "@/lib/alerts";
import { logEvent } from "@/lib/logger";
import { accountSite } from "@/lib/site-url";
import { PAYMENT_BASE_ALERT, PAYMENT_BASE_UNAVAILABLE, hypReturnUrls, paymentReturnBase } from "@/lib/payment-base";
import { openOrder } from "@/lib/order-attempts";
import { parseShownAmount, sameAmount } from "@/lib/order-expected";
import { createProductsOrder, type ProductsOrderBody } from "@/lib/order-create";
import { planCheckoutAllowed, planCheckoutMode } from "@/lib/plan-checkout-switch";
import { productOrdersAllowed, productOrdersMode } from "@/lib/product-orders-switch";
import { resolvePrice } from "@/lib/plan-pricing";
import { getPlanPricingMap } from "@/lib/plan-pricing-storage";
import { canPurchasePlan, isValidPlanKey, planByKey } from "@/lib/plans";
import { offerOfPlan, siteAllows, WRONG_SITE } from "@/lib/site-offers";

// Crée une commande HYP pour le tenant courant et renvoie l'URL de paiement
// hébergée. On verrouille la suppression auto (deletionLockedUntil) 2h pour
// éviter une race avec le cron trial-cleanup pendant que l'utilisateur paie.
export async function POST(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;

  try {
    const parsed = await parseJsonBody<{
      plan?: string;
      period?: string;
      locale?: string;
      expected?: unknown;
    }>(req);
    if (!parsed.ok) return parsed.response;
    // P4: the multi-line body `{ products: { base, addons }, period, locale }`
    // has its own path (lib/order-create.ts). Every other body takes the
    // legacy path below, unchanged.
    const raw: unknown = parsed.data;
    if (raw && typeof raw === "object" && Object.prototype.hasOwnProperty.call(raw, "products")) {
      // PRODUCT_ORDERS gates creation FIRST: nothing computed, written,
      // logged or sent to HYP when it refuses (same code for off and for a
      // tenant under "admin", no hint).
      const mode = productOrdersMode();
      let isAdmin = false;
      if (mode === "admin") {
        const [me] = await db.select({ role: users.role }).from(users).where(eq(users.id, guard.userId)).limit(1);
        isAdmin = me?.role === "admin";
      }
      if (!productOrdersAllowed(mode, isAdmin)) {
        return NextResponse.json({ error: "product_orders_disabled" }, { status: 400 });
      }
      if (Object.prototype.hasOwnProperty.call(raw, "plan")) {
        return NextResponse.json({ error: "ambiguous_body" }, { status: 400 });
      }
      const r = await createProductsOrder(guard.userId, raw as ProductsOrderBody);
      return NextResponse.json(r.body, { status: r.status });
    }
    // PLAN_CHECKOUT gates the legacy checkout FIRST (real HYP terminal in
    // production; unset = off): no plan validation, no pricing read, no order
    // row, no event, no HYP call when it refuses. Same 403 for off and for a
    // tenant under "admin". The role is read only in "admin" mode.
    const checkoutMode = planCheckoutMode();
    let checkoutAdmin = false;
    if (checkoutMode === "admin") {
      const [me] = await db.select({ role: users.role }).from(users).where(eq(users.id, guard.userId)).limit(1);
      checkoutAdmin = me?.role === "admin";
    }
    if (!planCheckoutAllowed(checkoutMode, checkoutAdmin)) {
      return NextResponse.json({ error: "plan_checkout_off" }, { status: 403 });
    }
    const body = parsed.data;
    const { plan, period } = body;

    if (!isValidPlanKey(plan)) {
      return NextResponse.json({ error: "invalid plan" }, { status: 400 });
    }
    if (period !== "monthly" && period !== "annual") {
      return NextResponse.json({ error: "invalid period" }, { status: 400 });
    }

    const [user] = await db
      .select({
        locale: users.locale,
        email: users.email,
        displayName: users.displayName,
        subscriptionPlan: users.subscriptionPlan,
        site: users.site,
      })
      .from(users)
      .where(eq(users.id, guard.userId))
      .limit(1);
    if (!user) {
      return NextResponse.json({ error: "not found" }, { status: 404 });
    }
    // Every plan is a reception plan: a vox (Connect only) or leads (sales
    // only) account is refused here, before any order row, event, lock or
    // HYP call (lib/site-offers.ts).
    if (!siteAllows(user.site, offerOfPlan(plan))) {
      return NextResponse.json(WRONG_SITE, { status: 409 });
    }
    // Legacy plans (Permanence) can only be renewed by their subscribers.
    if (!canPurchasePlan(plan, user.subscriptionPlan)) {
      return NextResponse.json({ error: "plan_not_offered" }, { status: 400 });
    }

    // Nom client envoyé à HYP — la société de crédit refuse sans prénom NI nom.
    // displayName si présent, sinon la partie locale de l'email, jamais vide.
    const fullName = (user.displayName ?? "").trim();
    const emailLocal = user.email.split("@")[0] || "Client";
    const nameParts = fullName ? fullName.split(/\s+/) : [];
    const clientName = nameParts[0] || emailLocal;
    const clientLName =
      nameParts.length > 1 ? nameParts.slice(1).join(" ") : undefined;

    // Devise = langue de la PAGE où le tenant est (envoyée par le client),
    // pas la locale figée du compte — sinon le prix affiché (basé sur la
    // langue courante) et le montant facturé peuvent diverger. Fallback sur
    // users.locale puis "fr". Whitelist stricte (locale interpolée + devise).
    const locale =
      body.locale && ["fr", "he", "en"].includes(body.locale)
        ? body.locale
        : ["fr", "he", "en"].includes(user.locale)
          ? user.locale
          : "fr";

    const currency = currencyForLocale(locale);
    const coin = CURRENCY_COIN[currency];
    // Montant résolu côté serveur depuis la grille admin (jamais du client).
    const pricing = await getPlanPricingMap();
    const amount = resolvePrice(pricing, plan, period, currency);

    // `expected` = the total the page showed, only ever COMPARED, before
    // anything is written or sent: the order is for the amount on the screen.
    const shown = parseShownAmount(body.expected);
    if (!shown) return NextResponse.json({ error: "expected_required" }, { status: 400 });
    if (!sameAmount(shown, { amount, currency })) {
      return NextResponse.json({ error: "amount_changed", amount, currency }, { status: 409 });
    }

    // No usable public base → refused BEFORE anything is written or sent to
    // HYP (it used to hand HYP "undefined/api/…": charged, never activated).
    // SITE4: on the PAYER's site, so a vox payer comes back to vox.
    const base = paymentReturnBase(accountSite(user.site));
    if (!base) {
      void alertAdmins(PAYMENT_BASE_ALERT);
      return NextResponse.json({ error: PAYMENT_BASE_UNAVAILABLE }, { status: 503 });
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);

    const opened = await openOrder(guard.userId, now, (tx) => tx
      .insert(paymentOrders)
      .values({
        userId: guard.userId,
        planKey: plan,
        period,
        currency,
        coin,
        expectedAmount: amount,
        status: "pending",
        expiresAt,
      })
      .returning({ id: paymentOrders.id }));
    if ("refused" in opened) return NextResponse.json(opened.refused, { status: 429 });
    const { order } = opened;

    // Audit row (lib/events/audit-events.ts): what was to be charged, proof
    // only (no locale, no price grid: it survives the account).
    await logEvent({
      source: "web",
      event: "subscription_checkout_started",
      message: "subscription_checkout_started",
      userId: guard.userId,
      metadata: {
        orderId: order.id,
        plan,
        period,
        currency,
        amount,
      },
    });

    // Anti-race trial-cleanup : verrouille la suppression auto 2h le temps
    // que l'utilisateur finalise le paiement sur la page HYP.
    await db
      .update(users)
      .set({ deletionLockedUntil: new Date(now.getTime() + 2 * 60 * 60 * 1000) })
      .where(eq(users.id, guard.userId));

    // Succès ET annulation passent par le callback : il casse l'iframe vers le
    // top-level (le paiement tourne dans une iframe popup).
    const { successUrl, cancelUrl } = hypReturnUrls(base, locale);
    const info = planByKey(plan).name + " (" + period + ")";

    const url = await createPaymentUrl({
      orderId: order.id,
      amount,
      coin,
      info,
      pageLang: pageLangFor(locale),
      successUrl,
      cancelUrl,
      email: user.email,
      clientName,
      clientLName,
      // Émet un token récurrent (carte enregistrée) quand la tokenisation HYP
      // est activée sur le masof. Gated : le contrat token doit être vérifié
      // sur le masof avant d'activer le renouvellement auto (cf. spec Phase D).
      issueToken: process.env.HYP_TOKENS_ENABLED === "1",
    });

    return NextResponse.json({ url });
  } catch (e) {
    // W2: a fixed code (billing/client.tsx shows its own "paymentFailed"
    // sentence; trial-expired-gate.tsx reads only `url`); the HYP / DB text
    // to the log + the admin-only event.
    return safeErrorResponse({ code: "internal", route: "hyp/create-payment", error: e, userId: guard.userId, status: 500 });
  }
}

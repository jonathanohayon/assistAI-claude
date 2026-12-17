import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { internalSiteParam, siteEmailMatch } from "@/lib/auth/account-lookup";
import { requireInternalSecret } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { auditCode } from "@/lib/events/audit-events";
import { logEvent } from "@/lib/logger";
import { offerOfPlan, siteAllows, WRONG_SITE } from "@/lib/site-offers";

// Internal-only setter pour piloter l'état d'abonnement d'un user sans
// passer par Stripe / dashboard billing. Gated INTERNAL_SECRET. Utilisé
// pour les comptes ops (admin, comptes test, premiers clients qui paient
// hors Stripe) qu'on veut sortir du gate trial.
//
// Body :
//   { email?, site?, userId?, status?, plan?, clearTrialDates? }
// - site : the site `email` is looked up on (SITE2, default "reception")
// - status : 'trialing' | 'active' | 'expired' | 'cancelled'
// - plan : 'whatsapp' | 'global' | 'premium' (legacy 'essential' accepté)
// - clearTrialDates : true → met trial_ends_at + trial_warning_sent_at à
//   NULL (utile quand on passe trial → active : on veut plus que le cron
//   trial-cleanup les supprime).
export async function POST(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody<{
    email?: string;
    /** SITE2: the site `email` is looked up on (default "reception"). */
    site?: string;
    userId?: string;
    status?: string;
    plan?: string;
    clearTrialDates?: boolean;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const site = internalSiteParam(body.site);
  if (!site) {
    return NextResponse.json({ error: "site invalide (reception|leads|vox)" }, { status: 400 });
  }

  let userId = body.userId;
  if (!userId && body.email) {
    const [u] = await db
      .select({ id: users.id })
      .from(users)
      .where(siteEmailMatch(site, body.email.toLowerCase()))
      .limit(1);
    if (!u) {
      return NextResponse.json({ error: "email introuvable" }, { status: 404 });
    }
    userId = u.id;
  }
  if (!userId) {
    return NextResponse.json(
      { error: "userId ou email requis" },
      { status: 400 },
    );
  }

  const updates: Partial<typeof users.$inferInsert> = {};
  if (body.status != null) {
    const allowed = ["trialing", "active", "expired", "cancelled"];
    if (!allowed.includes(body.status)) {
      return NextResponse.json(
        { error: `status invalide (${allowed.join("|")})` },
        { status: 400 },
      );
    }
    updates.subscriptionStatus = body.status;
  }
  if (body.plan != null) {
    // Every plan is a reception plan: refused for a vox / leads account
    // (lib/site-offers.ts), nothing written (status / trial dates included).
    const [t] = await db.select({ site: users.site }).from(users).where(eq(users.id, userId)).limit(1);
    if (t && !siteAllows(t.site, offerOfPlan(body.plan))) {
      return NextResponse.json(WRONG_SITE, { status: 409 });
    }
    updates.subscriptionPlan = body.plan;
  }
  if (body.clearTrialDates === true) {
    updates.trialEndsAt = null;
    updates.trialWarningSentAt = null;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { error: "Aucun champ à mettre à jour" },
      { status: 400 },
    );
  }

  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, userId))
    .returning({
      id: users.id,
      email: users.email,
      site: users.site,
      subscriptionStatus: users.subscriptionStatus,
      subscriptionPlan: users.subscriptionPlan,
      trialEndsAt: users.trialEndsAt,
      trialWarningSentAt: users.trialWarningSentAt,
    });

  // Audit (VP 17/12): every lifecycle transition writes its event, on the
  // account's row (lib/events/audit-events.ts): codes only.
  if (updated) {
    await logEvent({
      source: "admin",
      event: "internal_subscription_set",
      message: "internal_subscription_set",
      userId: updated.id,
      metadata: { status: auditCode(body.status), plan: auditCode(body.plan), clearTrialDates: body.clearTrialDates === true },
    });
  }

  return NextResponse.json({ ok: true, user: updated });
}

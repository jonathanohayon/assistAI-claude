import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { parseTimeZoneWrite } from "@/lib/account-timezone";
import { requireAdmin } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { emailFields } from "@/lib/event-pii";
import { isValidPlanKey } from "@/lib/plans";
import { fullyDeleteUser } from "@/lib/release-user";
import { offerOfPlan, siteAllows, WRONG_SITE } from "@/lib/site-offers";
import { accountSite } from "@/lib/site-url";

// Date très lointaine = "accès illimité" : le compte reste 'active' et n'est
// jamais expiré par le cron billing (qui ne flippe que les paidUntil < now).
const UNLIMITED_PAID_UNTIL = new Date("2099-12-31T00:00:00.000Z");

// PATCH /api/admin/users/[userId]
// Body { plan?, freeUnlimited?: boolean, timeZone?: string | null }
//   - plan : assigne un plan au tenant (whatsapp | global | premium).
//   - freeUnlimited true  : accès illimité GRATUIT (active, paidUntil=2099,
//       trial nettoyé, pas de renouvellement auto/facturation).
//   - freeUnlimited false : révoque → repasse 'expired' (paidUntil=now).
//   - timeZone (G2) : the account's IANA zone ("Europe/Paris", stored in its
//       canonical spelling); "" / null clears it (= Asia/Jerusalem); absent =
//       unchanged; anything else → 400 naming the field, nothing written.
//       Admin-only: tenants cannot edit it yet (a later product decision).
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const me = guard.admin;

  const { userId } = await params;
  const [target] = await db
    .select({ id: users.id, email: users.email, site: users.site })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!target)
    return NextResponse.json({ error: "user introuvable" }, { status: 404 });

  const parsed = await parseJsonBody<{
    plan?: string;
    freeUnlimited?: boolean;
    timeZone?: string | null;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const updates: Partial<typeof users.$inferInsert> = {};
  const changed: string[] = [];

  if (body.plan != null) {
    if (!isValidPlanKey(body.plan))
      return NextResponse.json({ error: "plan invalide" }, { status: 400 });
    // Every plan is a reception plan: refused for a vox / leads account
    // (lib/site-offers.ts), nothing written. freeUnlimited is not a plan
    // (account-wide access) and is not refused.
    if (!siteAllows(target.site, offerOfPlan(body.plan)))
      return NextResponse.json(WRONG_SITE, { status: 409 });
    updates.subscriptionPlan = body.plan;
    changed.push(`plan=${body.plan}`);
  }

  if (body.freeUnlimited === true) {
    updates.subscriptionStatus = "active";
    updates.paidUntil = UNLIMITED_PAID_UNTIL;
    updates.subscriptionPeriod = "annual";
    updates.autoRenew = false; // gratuit → aucune tentative de facturation
    updates.cancelledAt = null;
    updates.trialEndsAt = null;
    updates.trialWarningSentAt = null;
    updates.deletionLockedUntil = null;
    updates.scheduledPlan = null;
    updates.scheduledPlanAt = null;
    changed.push("free_unlimited=on");
  } else if (body.freeUnlimited === false) {
    updates.subscriptionStatus = "expired";
    updates.paidUntil = new Date();
    changed.push("free_unlimited=off");
  }

  // G2: from the RAW body (absent ≠ empty): absent keeps the stored zone.
  const tzWrite = parseTimeZoneWrite(body);
  if (tzWrite.kind === "invalid") return NextResponse.json({ error: tzWrite.error }, { status: 400 });
  if (tzWrite.kind === "set") {
    updates.timeZone = tzWrite.value;
    changed.push(`time_zone=${tzWrite.value ?? "(default)"}`);
  }

  if (changed.length === 0) {
    return NextResponse.json({ error: "rien à modifier" }, { status: 400 });
  }

  const [updated] = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, userId))
    .returning({
      subscriptionPlan: users.subscriptionPlan,
      subscriptionStatus: users.subscriptionStatus,
      paidUntil: users.paidUntil,
      timeZone: users.timeZone,
    });

  await logEvent({
    source: "web",
    event: "admin_subscription_set",
    message: `Admin ${me.id} → ${target.id} : ${changed.join(", ")}`,
    userId: me.id,
    metadata: { targetUserId: userId, changed },
  });

  // SITE8: an admin response describing an account carries its site.
  return NextResponse.json({ ok: true, user: { ...updated, site: accountSite(target.site) } });
}

// DELETE /api/admin/users/[userId]
// Wipes the tenant entirely. Schema cascades: agent_configs, calls,
// phone_numbers all drop with the user row. The events table FK is
// set null (audit trail kept under "(deleted user)" in logs).
//
// Refuses to delete:
//   - the calling admin themselves (would lock them out)
//   - any user that doesn't exist
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const me = guard.admin;

  const { userId } = await params;
  if (!userId) {
    return NextResponse.json({ error: "userId requis" }, { status: 400 });
  }

  if (userId === me.id) {
    return NextResponse.json(
      { error: "Tu ne peux pas te supprimer toi-même." },
      { status: 400 },
    );
  }

  // SITE8: the site is read before the row goes (the response carries it).
  const [before] = await db.select({ site: users.site }).from(users).where(eq(users.id, userId)).limit(1);

  // fullyDeleteUser libère les numéros Twilio AVANT de delete la row DB
  // (sinon la cascade phone_numbers efface les SID Twilio nécessaires).
  // Best-effort sur le release : on log les échecs mais on supprime quand
  // même côté DB pour pas laisser de tenant orphelin.
  const { release, email } = await fullyDeleteUser(userId);
  if (!email) {
    return NextResponse.json({ error: "user introuvable" }, { status: 404 });
  }

  await logEvent({
    source: "web",
    event: "tenant_deleted",
    message: `Admin ${me.id} a supprimé le tenant ${userId} · Twilio: ${release.releasedCount} libérés, ${release.failedCount} échecs`,
    userId: me.id,
    metadata: {
      deletedUserId: userId,
      ...emailFields(email),
      twilioReleased: release.releasedCount,
      twilioFailed: release.failedCount,
      twilioErrors: release.errors,
    },
  });

  return NextResponse.json({
    ok: true,
    deleted: { id: userId, email, site: accountSite(before?.site) },
    twilio: release,
  });
}

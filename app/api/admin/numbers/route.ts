import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { adminNumberAssignRefused, WRONG_SITE } from "@/lib/admin/account-site-rules";
import { requireAdmin } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { db } from "@/lib/db";
import { phoneNumbers, users } from "@/lib/db/schema";
import { normalizeE164 } from "@/lib/phone-utils";

export async function POST(req: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const parsed = await parseJsonBody<{
    userId?: string;
    phoneNumber?: string;
    label?: string;
    // 'whatsapp' = numéro WhatsApp Business (appels WhatsApp) → stocké avec le
    // préfixe `whatsapp:` pour que resolveTenantByPhone matche le canal. Défaut
    // 'pstn' (numéro téléphonique classique).
    channel?: string;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (!body.userId || !body.phoneNumber) {
    return NextResponse.json(
      { error: "userId + phoneNumber requis" },
      { status: 400 },
    );
  }

  const normalized = normalizeE164(body.phoneNumber);
  if (!/^\+\d{6,15}$/.test(normalized)) {
    return NextResponse.json(
      { error: "phoneNumber invalide (E.164 attendu, ex: +97220000000)" },
      { status: 400 },
    );
  }
  // Canal WhatsApp → on persiste `whatsapp:+<E164>` (cf. resolveTenantByPhone +
  // /api/twilio/voice-bridge qui réattache le préfixe au SIP user part).
  const stored =
    body.channel === "whatsapp" ? `whatsapp:${normalized}` : normalized;

  // Verify the target tenant exists.
  const [target] = await db
    .select({ id: users.id, site: users.site })
    .from(users)
    .where(eq(users.id, body.userId))
    .limit(1);
  if (!target) {
    return NextResponse.json({ error: "tenant introuvable" }, { status: 404 });
  }
  // SITE8: the ACCOUNT's site rules (lib/admin/account-site-rules.ts): a
  // manual number is reception's; nothing is written for another site.
  if (adminNumberAssignRefused(target.site)) {
    return NextResponse.json(WRONG_SITE, { status: 409 });
  }

  try {
    const [created] = await db
      .insert(phoneNumbers)
      .values({
        userId: body.userId,
        phoneNumber: stored,
        label: body.label?.trim() ?? "",
      })
      .returning();
    return NextResponse.json(created);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "insert failed";
    if (/duplicate|unique/i.test(msg)) {
      return NextResponse.json(
        { error: "Ce numéro est déjà assigné à un autre tenant" },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "id manquant" }, { status: 400 });
  }
  await db.delete(phoneNumbers).where(eq(phoneNumbers.id, id));
  return NextResponse.json({ ok: true });
}

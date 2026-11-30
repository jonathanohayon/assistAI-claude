import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { internalSiteParam, siteEmailMatch } from "@/lib/auth/account-lookup";
import { adminNumberAssignRefused, WRONG_SITE } from "@/lib/admin/account-site-rules";
import { requireInternalSecret } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { sealForStorage } from "@/lib/crypto/unreadable-secret";
import { db } from "@/lib/db";
import { agentConfigs, phoneNumbers, users } from "@/lib/db/schema";
import { normalizeE164 } from "@/lib/phone-utils";

// Internal-only backfill: recopie les valeurs Google globales (env) sur la
// ligne `users` d'un admin, et (optionnellement) upsert un phone_numbers
// row pour le mapper. Utile depuis le commit "Fix: isolation tenant Google"
// qui force chaque user à avoir son propre refresh_token —
// l'admin (qui tournait via env globaux) se retrouvait sans credentials.
//
// Gated par INTERNAL_SECRET (admin login pas toujours dispo en headless).

// GET = diag : renvoie l'état courant de l'admin (user + phone_numbers + agent_config)
export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;
  const email = req.nextUrl.searchParams.get("email")?.toLowerCase();
  if (!email) {
    return NextResponse.json({ error: "email requis" }, { status: 400 });
  }
  // SITE2: ?site= (default "reception").
  const site = internalSiteParam(req.nextUrl.searchParams.get("site"));
  if (!site) {
    return NextResponse.json({ error: "site invalide (reception|leads|vox)" }, { status: 400 });
  }
  const [u] = await db
    .select({
      id: users.id,
      email: users.email,
      site: users.site,
      role: users.role,
      googleRefreshToken: users.googleRefreshToken,
      googleCalendarId: users.googleCalendarId,
      googleSheetId: users.googleSheetId,
    })
    .from(users)
    .where(siteEmailMatch(site, email))
    .limit(1);
  if (!u) return NextResponse.json({ error: "user introuvable" }, { status: 404 });
  const phones = await db
    .select()
    .from(phoneNumbers)
    .where(eq(phoneNumbers.userId, u.id));
  const [cfg] = await db
    .select({ id: agentConfigs.id, ownerWhatsapp: agentConfigs.ownerWhatsapp })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, u.id))
    .limit(1);
  return NextResponse.json({
    user: {
      id: u.id,
      email: u.email,
      site: u.site,
      role: u.role,
      googleConnected: Boolean(u.googleRefreshToken),
      googleCalendarId: u.googleCalendarId,
      googleSheetId: u.googleSheetId,
    },
    phones: phones.map((p) => ({
      phoneNumber: p.phoneNumber,
      label: p.label,
      twilioSid: p.twilioSid,
    })),
    agentConfig: cfg ? { id: cfg.id, ownerWhatsapp: cfg.ownerWhatsapp } : null,
  });
}

export async function POST(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody<{
    email?: string;
    /** SITE2: the site `email` is looked up on (default "reception"). */
    site?: string;
    userId?: string;
    phoneNumber?: string;
    label?: string;
    twilioSid?: string;
    countryCode?: string;
    role?: "admin" | "user";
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
      return NextResponse.json({ error: "user introuvable" }, { status: 404 });
    }
    userId = u.id;
  }
  if (!userId) {
    return NextResponse.json(
      { error: "userId ou email requis" },
      { status: 400 },
    );
  }

  // SITE8: a phone_numbers row is reception's resource
  // (lib/admin/account-site-rules.ts): refused for another site's account
  // BEFORE anything is written.
  if (body.phoneNumber) {
    const [acct] = await db.select({ site: users.site }).from(users).where(eq(users.id, userId)).limit(1);
    if (acct && adminNumberAssignRefused(acct.site)) {
      return NextResponse.json(WRONG_SITE, { status: 409 });
    }
  }

  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  const sheetId = process.env.GOOGLE_SHEET_ID;

  if (!refreshToken) {
    return NextResponse.json(
      { error: "GOOGLE_REFRESH_TOKEN absent dans l'env" },
      { status: 500 },
    );
  }

  const updateSet: {
    googleRefreshToken: string;
    googleCalendarId: string;
    googleSheetId: string;
    role?: string;
  } = {
    // E1: sealed when SECRETS_KEY is set.
    googleRefreshToken: sealForStorage(refreshToken),
    googleCalendarId: calendarId || "primary",
    googleSheetId: sheetId || "",
  };
  if (body.role === "admin" || body.role === "user") {
    updateSet.role = body.role;
  }

  const [updated] = await db
    .update(users)
    .set(updateSet)
    .where(eq(users.id, userId))
    .returning({
      id: users.id,
      email: users.email,
      site: users.site,
      role: users.role,
      googleCalendarId: users.googleCalendarId,
      googleSheetId: users.googleSheetId,
    });

  if (!updated) {
    return NextResponse.json({ error: "user introuvable" }, { status: 404 });
  }

  // Optionnel : upsert un phone_numbers row pour mapper le numéro à l'admin.
  let phoneUpsert: { phoneNumber: string; userId: string } | null = null;
  if (body.phoneNumber) {
    const e164 = normalizeE164(body.phoneNumber);
    // S'il existe déjà (même mappé à un autre user), on le repointe sur l'admin.
    const [existing] = await db
      .select()
      .from(phoneNumbers)
      .where(eq(phoneNumbers.phoneNumber, e164))
      .limit(1);
    if (existing) {
      const [up] = await db
        .update(phoneNumbers)
        .set({
          userId,
          label: body.label ?? existing.label,
          twilioSid: body.twilioSid ?? existing.twilioSid,
          countryCode: body.countryCode ?? existing.countryCode,
        })
        .where(eq(phoneNumbers.id, existing.id))
        .returning();
      phoneUpsert = { phoneNumber: up.phoneNumber, userId: up.userId };
    } else {
      const [ins] = await db
        .insert(phoneNumbers)
        .values({
          userId,
          phoneNumber: e164,
          label: body.label ?? "",
          twilioSid: body.twilioSid ?? "",
          countryCode: body.countryCode ?? "",
        })
        .returning();
      phoneUpsert = { phoneNumber: ins.phoneNumber, userId: ins.userId };
    }
  }

  return NextResponse.json({
    ok: true,
    user: updated,
    refreshTokenSet: true,
    phoneUpsert,
  });
}

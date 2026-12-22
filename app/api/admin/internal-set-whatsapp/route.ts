import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { internalSiteParam, siteEmailMatch } from "@/lib/auth/account-lookup";
import { requireInternalSecret } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { db } from "@/lib/db";
import { agentConfigs, users } from "@/lib/db/schema";
import { ownerWhatsappToSave } from "@/lib/owner-whatsapp-load";

// Internal-only setter so an admin (or me, with INTERNAL_SECRET) can update
// any tenant's owner_whatsapp without going through the dashboard. Gated by
// INTERNAL_SECRET because admin login may not be available headless.
export async function POST(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody<{
    email?: string;
    /** SITE2: the site `email` is looked up on (default "reception"). */
    site?: string;
    userId?: string;
    ownerWhatsapp?: string;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const site = internalSiteParam(body.site);
  if (!site) {
    return NextResponse.json({ error: "site invalide (reception|leads|vox)" }, { status: 400 });
  }

  if (!body.ownerWhatsapp) {
    return NextResponse.json(
      { error: "ownerWhatsapp manquant" },
      { status: 400 },
    );
  }

  // Resolve user by email or userId.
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

  const wa = await ownerWhatsappToSave(userId, body.ownerWhatsapp);
  if (!wa.ok) return NextResponse.json({ error: wa.error }, { status: 400 });

  const [updated] = await db
    .update(agentConfigs)
    .set({ ownerWhatsapp: wa.value, updatedAt: new Date() })
    .where(eq(agentConfigs.userId, userId))
    .returning();

  if (!updated) {
    return NextResponse.json(
      { error: "agent_config introuvable pour ce user" },
      { status: 404 },
    );
  }

  return NextResponse.json({
    ok: true,
    userId,
    ownerWhatsapp: updated.ownerWhatsapp,
  });
}

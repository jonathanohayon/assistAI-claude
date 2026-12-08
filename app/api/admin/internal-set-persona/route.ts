import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { internalSiteParam, siteEmailMatch } from "@/lib/auth/account-lookup";
import { requireInternalSecret } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { db } from "@/lib/db";
import { agentConfigs, phoneNumbers, users } from "@/lib/db/schema";
import { engineLanguageSaveRefusal } from "@/lib/engine-language-save";
import { inboundPersonaAfterLegacy } from "@/lib/persona/store";
import { inboundLegacyVoiceUpdates } from "@/lib/voice/route-writes";

// Internal-only setter pour piloter agent_configs.instructions /
// greetingInstructions / voice / primaryLanguage d'un tenant sans passer
// par l'UI admin (utile en autonome via INTERNAL_SECRET, scripts ops).
// Resolves user par phone OR email OR userId.
export async function POST(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody<{
    phone?: string;
    email?: string;
    /** SITE2: the site `email` is looked up on (default "reception"). */
    site?: string;
    userId?: string;
    instructions?: string;
    greetingInstructions?: string;
    voice?: string;
    primaryLanguage?: string;
    inheritAdminGlobals?: boolean;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const site = internalSiteParam(body.site);
  if (!site) {
    return NextResponse.json({ error: "site invalide (reception|leads|vox)" }, { status: 400 });
  }

  let userId = body.userId;
  if (!userId && body.phone) {
    const clean = body.phone.replace(/[\s()-]/g, "");
    const e164 = clean.startsWith("+") ? clean : `+${clean}`;
    const [pn] = await db
      .select()
      .from(phoneNumbers)
      .where(eq(phoneNumbers.phoneNumber, e164))
      .limit(1);
    if (!pn) {
      return NextResponse.json(
        { error: `phone introuvable: ${e164}` },
        { status: 404 },
      );
    }
    userId = pn.userId;
  }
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
      { error: "phone, email ou userId requis" },
      { status: 400 },
    );
  }

  const updates: Partial<typeof agentConfigs.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (body.instructions != null) updates.instructions = body.instructions;
  if (body.greetingInstructions != null)
    updates.greetingInstructions = body.greetingInstructions;
  if (body.voice != null) updates.voice = body.voice;
  if (body.primaryLanguage != null) {
    if (!["fr", "he", "en"].includes(body.primaryLanguage)) {
      return NextResponse.json(
        { error: "primaryLanguage invalide (fr|he|en)" },
        { status: 400 },
      );
    }
    updates.primaryLanguage = body.primaryLanguage;
  }
  if (body.inheritAdminGlobals != null) {
    updates.inheritAdminGlobals = Boolean(body.inheritAdminGlobals);
  }

  // ENGINE × LANGUAGE (VP rule): same refusal as the admin config route.
  if (updates.primaryLanguage) {
    const [cur] = await db
      .select({
        realtimeProvider: agentConfigs.realtimeProvider,
        model: agentConfigs.model,
        primaryLanguage: agentConfigs.primaryLanguage,
        voiceProfile: agentConfigs.voiceProfile,
      })
      .from(agentConfigs)
      .where(eq(agentConfigs.userId, userId))
      .limit(1);
    if (cur) {
      const refusal = await engineLanguageSaveRefusal(userId, cur, { ...cur, primaryLanguage: updates.primaryLanguage }, true);
      if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });
    }
  }

  // Voice (V5) and persona (P3) contracts, write-alongside, same writers as
  // the dashboard and admin config routes: the stored voice (voice_config)
  // and persona (persona_config) are refreshed from the merged columns in the
  // same update, so they never drift from `voice` / `greetingInstructions` /
  // `primaryLanguage`. Voice: the stored style is kept, a stored v2 voice is
  // left as stored. Persona: what the columns can't hold (an "auto"
  // greeting's sentence, `languages`) is kept from the stored persona.
  const [current] = await db.select().from(agentConfigs).where(eq(agentConfigs.userId, userId)).limit(1);
  if (!current) {
    return NextResponse.json(
      { error: "agent_config introuvable pour ce user" },
      { status: 404 },
    );
  }
  const voiceFields = inboundLegacyVoiceUpdates(current, updates);
  const personaConfig = inboundPersonaAfterLegacy(current, updates);

  const [updated] = await db
    .update(agentConfigs)
    .set({ ...updates, ...voiceFields, personaConfig })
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
    updatedFields: Object.keys(updates).filter((k) => k !== "updatedAt"),
  });
}

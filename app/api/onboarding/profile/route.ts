import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { verifiedWriteGate } from "@/lib/api/auth-guards";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { db } from "@/lib/db";
import { inboundContractRefresh } from "@/lib/agent-config-contracts";
import { agentConfigs, users } from "@/lib/db/schema";
import { engineLanguageSaveRefusal } from "@/lib/engine-language-save";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

interface ProfileBody {
  displayName?: string;
  primaryLanguage?: string;
}

// POST /api/onboarding/profile
//   Persiste deux préférences "douces" choisies à l'étape activité de
//   l'onboarding : le nom affiché de l'entreprise (users.displayName) et la
//   langue principale de l'agent (agentConfigs.primaryLanguage). Best-effort,
//   tout est optionnel — chaque champ est mis à jour seulement s'il est valide.
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Verified e-mail before any write (lib/api/verified-gate.ts).
  const unverified = await verifiedWriteGate();
  if (unverified) return unverified;
  // Site guard (lib/api/site-guard.ts, reception + leads only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(session.user.id, ["reception", "leads"]);
  if (siteRefusal) return siteRefusal;

  const body = (await req.json().catch(() => ({}))) as ProfileBody;

  try {
    const displayName = body.displayName?.trim();
    if (displayName) {
      await db
        .update(users)
        .set({ displayName })
        .where(eq(users.id, session.user.id));
    }

    if (
      body.primaryLanguage &&
      ["fr", "he", "en"].includes(body.primaryLanguage)
    ) {
      // ENGINE × LANGUAGE (VP rule): a language the account's effective
      // engine can't speak → 409 language_unsupported_by_engine (no engine
      // name: a tenant route), nothing written.
      // The whole row: the stored contracts are refreshed from it below.
      const [cur] = await db
        .select()
        .from(agentConfigs)
        .where(eq(agentConfigs.userId, session.user.id))
        .limit(1);
      if (cur) {
        const refusal = await engineLanguageSaveRefusal(session.user.id, cur, { ...cur, primaryLanguage: body.primaryLanguage }, false);
        if (refusal) return NextResponse.json(refusal.body, { status: refusal.status });
      }
      // The language is a persona column: persona_config (and voice_config)
      // are refreshed in the same update (lib/agent-config-contracts.ts). No
      // row → the update matches nothing, as before.
      await db
        .update(agentConfigs)
        .set({
          primaryLanguage: body.primaryLanguage,
          ...(cur ? inboundContractRefresh(cur, { primaryLanguage: body.primaryLanguage }) : {}),
          updatedAt: new Date(),
        })
        .where(eq(agentConfigs.userId, session.user.id));
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    // A drizzle "Failed query: <SQL> params: …" never reaches the browser:
    // code only (lib/api/safe-error.ts), the detail goes to the admin event.
    return safeErrorResponse({ code: "internal", route: "onboarding/profile", error: e, userId: session.user.id });
  }
}

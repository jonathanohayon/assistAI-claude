import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { buildOpenerText } from "@/lib/opener";
import { effectiveGreeting } from "@/lib/ai-disclosure";
import { resolveOpenerAudio } from "@/lib/greeting-opener";
import { openerLeadGreeting, openerPlayable } from "@/lib/opener-engine";
import { spokenCompanyName } from "@/lib/spoken-company-name";
import { resolveTenantByPhone } from "@/lib/tenant";

export const dynamic = "force-dynamic";

// Endpoint interne consommé par le worker au décroché : renvoie l'audio
// d'accueil pré-généré (PCM16 24kHz mono) pour jouer un opener instantané.
// Gated INTERNAL_SECRET (comme /api/agent/config). Per-tenant : la voix, la
// langue et le texte viennent de la config du tenant résolu par le numéro.
//
// - 200 + corps binaire PCM (headers x-voice, x-sample-rate) → cache hit.
// - 204 → rien à jouer (tenant introuvable / greeting vide / voix→render KO) :
//   le worker retombe sur l'accueil modèle. Sur cache miss on lance la
//   génération en arrière-plan (jamais bloquant) pour que le prochain appel
//   soit instantané.
export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;
  const phone = req.nextUrl.searchParams.get("phone");
  if (!phone) {
    return NextResponse.json({ error: "phone requis" }, { status: 400 });
  }

  // Résolution EXACTE par numéro — pas de fallback default tenant ici (on ne
  // veut pas pré-render l'accueil d'un autre tenant).
  const tenant = await resolveTenantByPhone(phone);
  if (!tenant) return new NextResponse(null, { status: 204 });

  const { user, config } = tenant;
  // A number answered for a vox customer's agent ("lead"): that call's own greeting
  // and language, never the account's receptionist greeting.
  const lead = await openerLeadGreeting({ config, accountIsAdmin: user.role === "admin", accountSite: user.site, phone });
  if (!lead) return new NextResponse(null, { status: 204 });
  const language = lead === "account" ? (config.primaryLanguage ?? "fr") : lead.language;
  // The greeting the caller hears, AI disclosure included (same function as
  // /api/agent/config). Empty (no greeting, disclosure off) → 204, the model
  // handles it (admin per-plan fallback included).
  const text = buildOpenerText(lead === "account" ? effectiveGreeting(config, (await spokenCompanyName(user, config.business)).name) : lead.text, language);
  if (!text) return new NextResponse(null, { status: 204 });

  // The opener is OpenAI audio: played (and rendered) ONLY when this call is
  // OpenAI-served AND speaks the voice the opener is keyed and rendered on,
  // decided by the call path's own pipeline for this dialed number
  // (lib/opener-engine.ts openerPlayable: ONE rule for the neutral and the
  // styled opener). Gemini / Grok served, another voice, or the decision
  // failing → 204, no render: the worker speaks the model's greeting in the
  // served voice (one voice per call).
  if (!(await openerPlayable({ config, accountIsAdmin: user.role === "admin", phone }))) {
    return new NextResponse(null, { status: 204 });
  }

  // Cache lookup + background render: lib/greeting-opener.ts. M5: the opener
  // (RECEPTION_STORED_VOICE=on: the stored voice, a non-warm style's words +
  // speed; off: today's neutral opener on the columns, verbatim) is derived
  // there and in openerPlayable from the same stored read as the call.
  const { hit, pending } = await resolveOpenerAudio({ config, userId: user.id, text, language });
  if (hit) {
    return new NextResponse(new Uint8Array(hit.audioPcm), {
      status: 200,
      headers: {
        "content-type": "application/octet-stream",
        "cache-control": "no-store",
        "x-voice": hit.voice,
        "x-sample-rate": String(hit.sampleRate),
        // Texte de l'opener (base64 UTF-8 → safe pour l'hébreu) : le worker le
        // passe à session.say({ addToChatCtx }) pour que le modèle sache qu'il
        // a déjà accueilli et ne resalue pas.
        "x-opener-text": Buffer.from(text, "utf8").toString("base64"),
      },
    });
  }

  // Miss → génère en arrière-plan, ne bloque jamais l'appel.
  void pending;
  return new NextResponse(null, { status: 204 });
}

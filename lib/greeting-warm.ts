// Génération PROACTIVE de l'audio d'accueil : à appeler en fire-and-forget
// après qu'un tenant a sauvé sa config (greeting / voix / langue), pour que le
// 1er appel soit déjà instantané. Relit l'état post-update → toujours cohérent.
// Best-effort : ne throw jamais (le lazy de l'endpoint reste le filet).

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs, users } from "@/lib/db/schema";
import { effectiveGreeting } from "@/lib/ai-disclosure";
import { resolveOpenerAudio } from "@/lib/greeting-opener";
import { buildOpenerText } from "@/lib/opener";
import { openerForCall } from "@/lib/voice/opener-served-engine";
import { openerPlayable } from "@/lib/opener-engine";

export async function warmGreetingAudioForUser(userId: string): Promise<void> {
  try {
    const [cfg] = await db
      .select({
        config: agentConfigs,
        greeting: agentConfigs.greetingInstructions,
        voice: agentConfigs.voice,
        language: agentConfigs.primaryLanguage,
        model: agentConfigs.model,
        row: agentConfigs,
        agentName: agentConfigs.agentName,
        aiDisclosureEnabled: agentConfigs.aiDisclosureEnabled,
        aiDisclosureText: agentConfigs.aiDisclosureText,
        businessName: users.displayName,
        role: users.role,
      })
      .from(agentConfigs)
      .innerJoin(users, eq(users.id, agentConfigs.userId))
      .where(eq(agentConfigs.userId, userId))
      .limit(1);
    if (!cfg) return;

    const language = cfg.language ?? "fr";
    const text = buildOpenerText(
      effectiveGreeting(
        {
          greetingInstructions: cfg.greeting,
          agentName: cfg.agentName,
          primaryLanguage: cfg.language,
          aiDisclosureEnabled: cfg.aiDisclosureEnabled,
          aiDisclosureText: cfg.aiDisclosureText,
        },
        cfg.businessName ?? "",
      ),
      language,
    );
    if (!text) return;

    // The opener is OpenAI audio, played only on OpenAI-served calls (lib/opener-engine.ts).
    if (!(await openerPlayable({ config: cfg.config, accountIsAdmin: cfg.role === "admin", phone: null }))) return;
    // M5: the same opener (voice, style) and cache as /api/agent/greeting-audio
    // (switch off: the columns, today's key and render).
    // The style only on an OpenAI-served call (lib/voice/opener-served-engine.ts).
    const opener = await openerForCall(cfg.row);
    // Cached → nothing pending; a miss (a styled miss too, even with the neutral audio cached) → await its render.
    const { pending } = await resolveOpenerAudio({ userId, text, language, ...opener });
    if (pending) await pending;
  } catch {
    /* best-effort */
  }
}

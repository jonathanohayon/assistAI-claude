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
import { openerPlayable } from "@/lib/opener-engine";
import { spokenCompanyName } from "@/lib/spoken-company-name";

export async function warmGreetingAudioForUser(userId: string): Promise<void> {
  try {
    const [cfg] = await db
      .select({
        config: agentConfigs,
        greeting: agentConfigs.greetingInstructions,
        voice: agentConfigs.voice,
        language: agentConfigs.primaryLanguage,
        model: agentConfigs.model,
        agentName: agentConfigs.agentName,
        aiDisclosureEnabled: agentConfigs.aiDisclosureEnabled,
        aiDisclosureText: agentConfigs.aiDisclosureText,
        displayName: users.displayName,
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
        (await spokenCompanyName({ id: userId, displayName: cfg.displayName }, cfg.config.business)).name,
      ),
      language,
    );
    if (!text) return;

    // M5: the same opener (voice, style: derived inside the resolver and the
    // gate from the stored read the call uses) and cache as
    // /api/agent/greeting-audio (switch off: the columns, today's key and render).
    // Cached → nothing to do. A miss (a styled miss too, even with the neutral
    // audio cached) → the gate, then the render. The opener is OpenAI audio,
    // played only on OpenAI-served calls speaking its voice (lib/opener-engine.ts):
    // an account whose receptionist calls run on Gemini / Grok never pays a
    // render that would never be played. Same order as before: cache, gate, render.
    const { pending } = await resolveOpenerAudio({
      config: cfg.config,
      userId,
      text,
      language,
      beforeRender: () => openerPlayable({ config: cfg.config, accountIsAdmin: cfg.role === "admin", phone: null }),
    });
    if (pending) await pending;
  } catch {
    /* best-effort */
  }
}

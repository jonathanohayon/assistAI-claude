// Génération PROACTIVE de l'audio d'accueil : à appeler en fire-and-forget
// après qu'un tenant a sauvé sa config (greeting / voix / langue), pour que le
// 1er appel soit déjà instantané. Relit l'état post-update → toujours cohérent.
// Best-effort : ne throw jamais (le lazy de l'endpoint reste le filet).

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs, users } from "@/lib/db/schema";
import { effectiveGreeting } from "@/lib/ai-disclosure";
import {
  getGreetingAudio,
  putGreetingAudio,
} from "@/lib/greeting-audio-storage";
import { renderOpenerAudio } from "@/lib/greeting-render";
import { buildOpenerText, openerHash } from "@/lib/opener";
import { receptionistOpenerVoice } from "@/lib/voice/reception-stored-voice";

export async function warmGreetingAudioForUser(userId: string): Promise<void> {
  try {
    const [cfg] = await db
      .select({
        greeting: agentConfigs.greetingInstructions,
        voice: agentConfigs.voice,
        language: agentConfigs.primaryLanguage,
        model: agentConfigs.model,
        voiceConfig: agentConfigs.voiceConfig,
        configId: agentConfigs.id,
        agentName: agentConfigs.agentName,
        aiDisclosureEnabled: agentConfigs.aiDisclosureEnabled,
        aiDisclosureText: agentConfigs.aiDisclosureText,
        businessName: users.displayName,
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

    // M5: the same opener voice as /api/agent/greeting-audio (switch off: the columns, as before).
    const opener = receptionistOpenerVoice({ voice: cfg.voice, model: cfg.model, voiceConfig: cfg.voiceConfig, id: cfg.configId, userId });
    const key = {
      userId,
      textHash: openerHash(text),
      voice: opener.voice,
      language,
    };
    if (await getGreetingAudio(key)) return; // déjà en cache

    const r = await renderOpenerAudio({
      text,
      voice: opener.voice,
      model: opener.model,
    });
    await putGreetingAudio(key, r.pcm, r.sampleRate);
  } catch {
    /* best-effort */
  }
}

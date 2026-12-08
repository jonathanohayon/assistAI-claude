// `wouldFallBack` (VP rule, part 3): a per-product DEFAULT engine change (the
// catalogue's engine override; the global default is OpenAI, not a setting)
// is NOT refused; the admin response carries how many accounts would fall
// back on language with it. Computed, NO write, no alert. SERVER-ONLY.
//
// An account counts once when ANY of its call paths would not run on its
// resolved engine because of the language (a fallback, or no engine of the
// fixed order speaking it): its inbound calls (agent_configs.primary_language)
// or its outbound agents' calls (each agent's language). Same decide* and the
// same pure languageGuard as the call (lib/engine-language-guard.ts).

import { db } from "@/lib/db";
import { agentConfigs, outboundAgents } from "@/lib/db/schema";
import { languageGuard } from "@/lib/engine-language-guard";
import { fallbackOpenaiDefault } from "@/lib/engine-language-voice";
import type { EngineLanguages } from "@/lib/engine-languages";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import type { EngineOverrides } from "@/lib/engine-override";
import { decideInboundEngine, decideSalesEngine, NO_ENGINE_ALERT, type DecideDeps } from "@/lib/engine-override-load";
import { honouredOptions } from "@/lib/engine-resolve";
import { outboundModel } from "@/lib/voice/serve";
import { defaultOpenaiModel, servedModelOn, servedOpenaiModel } from "@/lib/openai-latest-model";

export type FallbackAccount = {
  userId: string;
  config: { realtimeProvider: string | null; model: string | null; primaryLanguage: string | null } | null;
  /** The languages of the account's outbound agents (each || "fr"). */
  agentLanguages: string[];
};

/** Accounts with a receptionist config or an outbound agent (explicit column picks). */
async function loadAccounts(): Promise<FallbackAccount[]> {
  const configs = await db
    .select({ userId: agentConfigs.userId, realtimeProvider: agentConfigs.realtimeProvider, model: agentConfigs.model, primaryLanguage: agentConfigs.primaryLanguage })
    .from(agentConfigs);
  const agents = await db.select({ userId: outboundAgents.userId, language: outboundAgents.language }).from(outboundAgents);
  const byUser = new Map<string, FallbackAccount>();
  for (const c of configs) byUser.set(c.userId, { userId: c.userId, config: { realtimeProvider: c.realtimeProvider, model: c.model, primaryLanguage: c.primaryLanguage }, agentLanguages: [] });
  for (const a of agents) {
    const acc = byUser.get(a.userId) ?? { userId: a.userId, config: null, agentLanguages: [] };
    const l = a.language || "fr";
    if (!acc.agentLanguages.includes(l)) acc.agentLanguages.push(l);
    byUser.set(a.userId, acc);
  }
  return [...byUser.values()];
}

/** Would this account fall back on language with these overrides? */
export async function accountWouldFallBack(
  acc: FallbackAccount,
  overrides: EngineOverrides,
  languages: EngineLanguages,
  deps: Pick<DecideDeps, "entitled" | "clientSalesOverride"> = {},
): Promise<boolean> {
  const d: DecideDeps = { ...deps, overrides: async () => overrides, languages: async () => languages };
  if (acc.config) {
    const language = acc.config.primaryLanguage || "fr";
    const { decision } = await decideInboundEngine(acc.userId, acc.config, NO_ENGINE_ALERT, d);
    const g = languageGuard({
      engine: decision.engine,
      model: servedModelOn(decision.engine, decision.model),
      openaiModel: servedOpenaiModel(acc.config.model),
      openaiDefaultModel: defaultOpenaiModel(),
      language,
      languages,
      honoured: honouredOptions("reception"),
    });
    if (g.kind !== "speaks") return true;
  }
  const today = { engine: "openai" as const, model: outboundModel() };
  for (const language of acc.agentLanguages) {
    const { decision } = await decideSalesEngine("campaign", acc.userId, language, today, NO_ENGINE_ALERT, d);
    const g = languageGuard({ engine: decision.engine, model: decision.model, openaiModel: today.model, openaiDefaultModel: fallbackOpenaiDefault("campaign"), language, languages, honoured: honouredOptions("sales") });
    if (g.kind !== "speaks") return true;
  }
  return false;
}

/** How many accounts would fall back on language with these overrides (no write). */
export async function countLanguageFallbacks(
  overrides: EngineOverrides,
  io: { accounts?: () => Promise<FallbackAccount[]>; languages?: () => Promise<EngineLanguages> } = {},
): Promise<number> {
  const [accounts, languages] = await Promise.all([(io.accounts ?? loadAccounts)(), (io.languages ?? (() => getEngineLanguages()))()]);
  let n = 0;
  for (const acc of accounts) if (await accountWouldFallBack(acc, overrides, languages)) n++;
  return n;
}

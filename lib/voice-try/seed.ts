// What the vox home's real-voice try (#669) is seeded with: the content of its
// ONE account (lib/voice-try/account.ts writes it, once, at the first mint).
// PURE (no database, no network): the unit suite and the DB suite read it.
//
// The try runs on the REALTIME engine (VP decision): its ONE connector is in
// « lead » mode, so Tamara's model talks and the vox sample agent
// (lib/sample-agent.ts) is the client agent it asks for the fictional
// business's facts (machines, prices, coffee advice). The fictional
// business is the sample's own (« Comptoir Exemple », a coffee-machine specialist),
// so the sheet, the tool and the opening line agree.
//
// The try is PUBLIC and UNMETERED, so the content rules are strict:
//   - the opening line names the fictional business and says ONCE that this
//     is a demo with an AI voice;
//   - it answers only about that business and about what Tamara does, and
//     declines anything else in ONE sentence, then returns to the demo;
//   - it never collects personal data: a name or a number offered is not
//     repeated back and nothing more is asked.
//
// ONE account serves both languages (VOICE_TRY_LOCALES: fr, en): the call's
// language comes from the visitor's locale (the mint's
// profile.language.preferred → the call's ONE language, which the
// instructions' language block names). So:
//   - the instructions hold a French part and an English part, each with its
//     own opening line; the model follows the part of the call's language;
//   - the stored greeting is EMPTY and the automatic AI disclosure OFF: the
//     greeting column is spoken LITERALLY in one language (the worker's
//     "say textually" wrapper, the pre-rendered opener), and the disclosure
//     would add a sentence in the ACCOUNT's language (fr) to an English try.
//     With both empty, the worker asks the model for its first reply and the
//     instructions' opening line (in the call's language) is it. The per-plan
//     greeting template is never served to the try either
//     (lib/voice-try/greeting-fallback.ts);
//   - inheritAdminGlobals OFF: the per-plan admin blocks are written for a
//     real receptionist (taking a message: a name, a number), which the try
//     must never do. The prompt is then persona + company sheet + language.
//
// Changing anything here changes what a NEW seed writes only: rows that
// already exist and differ are a drift (never overwritten), see account.ts.

import { planSheetWrite } from "@/lib/knowledge/store";
import { EMPTY_COMPANY_SHEET, type CompanySheet } from "@/lib/knowledge/contract";
import type { BusinessConfig } from "@/lib/business";
import { DEFAULT_VOICE, type Voice, type VoiceEngine } from "@/lib/voice/contract";

/**
 * The try's voice: ONE named constant (OpenAI Realtime voice id, the stored
 * form), for fr AND en. Phase-3 listening may change it: a NEW seed then
 * writes the new one; existing rows are a drift until a human updates them.
 */
export const VOICE_TRY_VOICE = "marin";
/** The try's engine: OpenAI Realtime, pinned on the connector's voice (an explicit agent choice). */
export const VOICE_TRY_ENGINE: VoiceEngine = "openai";
/** The try connector's mode: Tamara's model leads, the sample agent answers its questions. */
export const VOICE_TRY_CONNECTOR_MODE = "lead" as const;
/** The OLD seed's mode (the sample read verbatim): rows still in it are the drift kind below. */
export const VOICE_TRY_OLD_CONNECTOR_MODE = "voice" as const;

/** The fictional business, as the sample agent plays it (lib/sample-agent-coffee.ts SHOP): one name in both languages. */
export const VOICE_TRY_BUSINESS = { fr: "Comptoir Exemple", en: "Comptoir Exemple" } as const;

/** The opening line, per language (Jonathan's words 21/12): the AI voice disclosed, the demo + the role said once. */
export const VOICE_TRY_OPENING = {
  fr: "Bonjour, je suis Tamara, une voix d'intelligence artificielle. Ceci est une démo : je joue une spécialiste de machines à café, et je peux vous aider à trouver le meilleur modèle pour vos besoins et votre budget.",
  en: "Hello, I'm Tamara, an AI voice. This is a demo: I'm playing a coffee machine specialist, and I can help you find the best model for your needs and your budget.",
} as const;

/** What changes with the business played. Every other line below is FIXED: an AI, a demo, no personal data, nothing sold, no price for Tamara. */
type Played = { name: string; opening: string; who: string; topics: string };

const instructionsFr = (b: Played): string => [
  "SI L'APPEL EST EN FRANÇAIS :",
  `Tu es Tamara, dans une démo publique du site : tu réponds au téléphone pour ${b.who}.`,
  "",
  `- Ta toute première réponse est cette phrase, mot pour mot, sans rien dire avant : « ${b.opening} » Tu ne redis plus ensuite que c'est une démo.`,
  `- Tu parles uniquement de ${b.topics}, pose la question à l'agent de ${b.name} et redis sa réponse ; n'invente rien.`,
  "- Ce que fait Tamara : elle répond au téléphone pour une entreprise et s'appuie sur l'agent de cette entreprise pour les réponses.",
  `- Pour toute autre demande, dis en une seule phrase que, dans cette démo, tu ne parles que de ${b.name} et de Tamara, puis reviens à la démo.`,
  "- Ne collecte jamais de données personnelles : ne demande ni nom, ni numéro, ni e-mail. Si la personne donne son nom ou un numéro, ne le répète pas et ne demande rien de plus.",
  "- Rien n'est vendu ni enregistré : c'est une démo.",
  "- Si on te demande comment avoir Tamara ou combien ça coûte : dis que l'on peut créer un compte et l'essayer gratuitement sur ce site, et que les tarifs sont sur la page Tarifs. Ne cite aucun prix de Tamara.",
  "- Réponds brièvement, une question à la fois.",
].join("\n");

const instructionsEn = (b: Played): string => [
  "IF THE CALL IS IN ENGLISH:",
  `You are Tamara, in a public demo on the website: you answer the phone for ${b.who}.`,
  "",
  `- Your very first reply is this sentence, word for word, with nothing said before it: "${b.opening}" After that, you never say again that this is a demo.`,
  `- You only talk about ${b.topics}, ask ${b.name}'s agent and repeat its answer; never invent anything.`,
  "- What Tamara does: she answers the phone for a business and relies on that business's agent for the answers.",
  `- For any other request, say in one sentence that in this demo you only talk about ${b.name} and Tamara, then return to the demo.`,
  "- Never collect personal data: never ask for a name, a number or an e-mail. If the caller gives their name or a number, don't repeat it and don't ask for anything more.",
  "- Nothing is sold or recorded: this is a demo.",
  "- If asked how to get Tamara or what it costs: say they can create an account and try it for free on this website, and that prices are on the Pricing page. Never quote a price for Tamara.",
  "- Answer briefly, one question at a time.",
].join("\n");

const instructionsOf = (fr: Played, en: Played): string => `${instructionsFr(fr)}\n\n${instructionsEn(en)}`;

/** The try's instructions (agent_configs.instructions): the French part, then the English part. */
export const VOICE_TRY_INSTRUCTIONS = instructionsOf(
  {
    name: "Comptoir Exemple",
    opening: VOICE_TRY_OPENING.fr,
    who: "Comptoir Exemple, un spécialiste fictif des machines à café",
    topics: "Comptoir Exemple, du café et de ce que fait Tamara. Pour les machines, leurs prix et les conseils café",
  },
  {
    name: "Comptoir Exemple",
    opening: VOICE_TRY_OPENING.en,
    who: "Comptoir Exemple, a fictional coffee machine specialist",
    topics: "Comptoir Exemple, coffee and what Tamara does. For the machines, their prices and coffee advice",
  },
);

/** The same, for the business of a PUBLISHED demo text (lib/demo-agent): its name and its opening line, nothing else of the text. */
function publishedInstructions(p: VoiceTryDemo): string {
  return instructionsOf(
    { name: p.name, opening: p.greeting.fr, who: p.name, topics: `${p.name} et de ce que fait Tamara. Pour toute question sur ${p.name}` },
    { name: p.name, opening: p.greeting.en, who: p.name, topics: `${p.name} and what Tamara does. For any question about ${p.name}` },
  );
}

/** The stored greeting: EMPTY on purpose (see the top of this file). */
export const VOICE_TRY_GREETING = "";

/** What the try takes from a published demo (lib/demo-agent/contract.ts DemoPrepared). */
export type VoiceTryDemo = { name: string; greeting: { fr: string; en: string } };

const publishedSheetPatch = (p: VoiceTryDemo) => ({
  identity: { name: p.name, tagline: "Démo du site / Website demo", email: "" },
  notes: [
    `Démo du site : rien n'est vendu ni enregistré. Toute information sur ${p.name} : demander à l'agent de ${p.name}.`,
    `Website demo: nothing sold or recorded. Any information about ${p.name}: ask ${p.name}'s agent.`,
  ].join("\n"),
});

/** The MINIMAL company sheet's input: the fictional business's name, and a note. No machine, no price (the sample owns them). */
const SHEET_PATCH = {
  identity: { name: "Comptoir Exemple", tagline: "Spécialiste fictif des machines à café / Fictional coffee machine specialist", email: "" },
  notes: [
    "Spécialiste fictif de la démo du site : aucune donnée réelle, rien n'est vendu ni enregistré. Machines, prix et conseils café : demander à l'agent de Comptoir Exemple.",
    "Fictional specialist of the website demo: no real data, nothing sold or recorded. Machines, prices and coffee advice: ask Comptoir Exemple's agent.",
  ].join("\n"),
};

/**
 * The sheet through THE store's own write (lib/knowledge/store.ts
 * planSheetWrite): the stored sheet (users.company_sheet) and the business
 * JSON the calls read (agent_configs.business), never drifting from each
 * other. Throws only if this file's own sheet were invalid (the unit suite
 * proves it is not).
 */
function plannedSheet(patch: typeof SHEET_PATCH): { sheet: CompanySheet; business: BusinessConfig } {
  const r = planSheetWrite(EMPTY_COMPANY_SHEET, patch, "admin");
  if (!r.ok) throw new Error(`voice-try seed: invalid company sheet (${r.fields.join(", ")})`);
  return { sheet: r.sheet, business: r.business };
}

/** The connector's voice (connectors.voice_config, contract v1): the constant voice on the constant engine. */
export function voiceTryConnectorVoice(): Voice {
  return { ...DEFAULT_VOICE, voiceId: VOICE_TRY_VOICE, engine: VOICE_TRY_ENGINE };
}

export type VoiceTrySeed = {
  /** users.company_sheet */
  companySheet: CompanySheet;
  agentConfig: {
    instructions: string;
    greetingInstructions: string;
    primaryLanguage: "fr";
    voice: string;
    aiDisclosureEnabled: false;
    inheritAdminGlobals: false;
    business: BusinessConfig;
  };
  connector: { mode: typeof VOICE_TRY_CONNECTOR_MODE; voiceConfig: Voice };
};

/**
 * Everything the seed writes beyond the fixed identity fields (a fresh object on each call). `demo` = the published
 * demo text's business; none (nothing published) = the coffee shop.
 */
export function voiceTrySeed(demo: VoiceTryDemo | null = null): VoiceTrySeed {
  const { sheet, business } = plannedSheet(demo ? publishedSheetPatch(demo) : SHEET_PATCH);
  return {
    companySheet: sheet,
    agentConfig: {
      instructions: demo ? publishedInstructions(demo) : VOICE_TRY_INSTRUCTIONS,
      greetingInstructions: VOICE_TRY_GREETING,
      // The ACCOUNT's language (the call's comes from the visitor's locale).
      primaryLanguage: "fr",
      voice: VOICE_TRY_VOICE,
      aiDisclosureEnabled: false,
      inheritAdminGlobals: false,
      business,
    },
    connector: { mode: VOICE_TRY_CONNECTOR_MODE, voiceConfig: voiceTryConnectorVoice() },
  };
}

/** One JSON text per value, whatever the key order (jsonb comes back with its own). */
export function canonicalJson(a: unknown): string {
  const canon = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(canon)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.keys(v as Record<string, unknown>)
              .sort()
              .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
          )
        : v;
  return JSON.stringify(canon(a));
}

/** JSON equality, key order ignored. */
export function sameJson(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

// ── The PREVIOUS seed (« Salon Exemple », until 21/12), FROZEN: never edit these texts. ──────────────────────────
// ensureTryAccount (lib/voice-try/account.ts) upgrades rows that equal it EXACTLY to today's seed, in place, once;
// a row equal to neither stays a drift (a human edited it). Only the fields that changed are kept here.
const PREVIOUS_BUSINESS = { fr: "Salon Exemple", en: "Example Salon" } as const;

const PREVIOUS_OPENING = {
  fr: "Bonjour, ici Salon Exemple, un salon de coiffure fictif. Ceci est une démo : je suis Tamara, une voix d'intelligence artificielle. Que voulez-vous savoir sur le salon ?",
  en: "Hello, this is Example Salon, a fictional hair salon. This is a demo: I'm Tamara, an AI voice. What would you like to know about the salon?",
} as const;

const PREVIOUS_INSTRUCTIONS_FR = [
  "SI L'APPEL EST EN FRANÇAIS :",
  "Tu es Tamara, dans une démo publique du site : tu réponds au téléphone pour Salon Exemple, un salon de coiffure fictif.",
  "",
  `- Ta toute première réponse est cette phrase, mot pour mot, sans rien dire avant : « ${PREVIOUS_OPENING.fr} » Tu ne redis plus ensuite que c'est une démo.`,
  "- Tu parles uniquement de Salon Exemple et de ce que fait Tamara. Pour les horaires, les prix, l'adresse et les créneaux du salon, pose la question à l'agent du salon et redis sa réponse ; n'invente rien.",
  "- Ce que fait Tamara : elle répond au téléphone pour une entreprise et s'appuie sur l'agent de cette entreprise pour les réponses.",
  "- Pour toute autre demande, dis en une seule phrase que, dans cette démo, tu ne parles que du salon et de Tamara, puis reviens à la démo.",
  "- Ne collecte jamais de données personnelles : ne demande ni nom, ni numéro, ni e-mail. Si la personne donne son nom ou un numéro, ne le répète pas et ne demande rien de plus.",
  "- Aucun rendez-vous n'est enregistré : c'est une démo.",
  "- Si on te demande comment avoir Tamara ou combien ça coûte : dis que l'on peut créer un compte et l'essayer gratuitement sur ce site, et que les tarifs sont sur la page Tarifs. Ne cite aucun prix.",
  "- Réponds brièvement, une question à la fois.",
].join("\n");

const PREVIOUS_INSTRUCTIONS_EN = [
  "IF THE CALL IS IN ENGLISH:",
  "You are Tamara, in a public demo on the website: you answer the phone for Example Salon, a fictional hair salon.",
  "",
  `- Your very first reply is this sentence, word for word, with nothing said before it: "${PREVIOUS_OPENING.en}" After that, you never say again that this is a demo.`,
  "- You only talk about Example Salon and about what Tamara does. For the salon's opening hours, prices, address and free slots, ask the salon's agent and repeat its answer; never invent anything.",
  "- What Tamara does: she answers the phone for a business and relies on that business's agent for the answers.",
  "- For any other request, say in one sentence that in this demo you only talk about the salon and Tamara, then return to the demo.",
  "- Never collect personal data: never ask for a name, a number or an e-mail. If the caller gives their name or a number, don't repeat it and don't ask for anything more.",
  "- No appointment is recorded: this is a demo.",
  "- If asked how to get Tamara or what it costs: say they can create an account and try it for free on this website, and that prices are on the Pricing page. Never quote a price.",
  "- Answer briefly, one question at a time.",
].join("\n");

const PREVIOUS_INSTRUCTIONS = `${PREVIOUS_INSTRUCTIONS_FR}\n\n${PREVIOUS_INSTRUCTIONS_EN}`;
void PREVIOUS_BUSINESS;

/** The MINIMAL company sheet's input: the fictional business's name, and a note. No service, no price (the sample owns them). */
const PREVIOUS_SHEET_PATCH = {
  identity: { name: "Salon Exemple (Example Salon)", tagline: "Salon de coiffure fictif / Fictional hair salon", email: "" },
  notes: [
    "Salon fictif de la démo du site : aucune donnée réelle, aucun rendez-vous enregistré. Horaires, prix, adresse et créneaux : demander à l'agent du salon.",
    "Fictional salon of the website demo: no real data, no appointment recorded. Opening hours, prices, address and free slots: ask the salon's agent.",
  ].join("\n"),
};

export type VoiceTryPreviousSeed = { companySheet: CompanySheet; instructions: string; business: BusinessConfig };

/** The salon seed's changed fields, as the old code wrote them (a fresh object on each call). */
export function voiceTryPreviousSeed(): VoiceTryPreviousSeed {
  const r = planSheetWrite(EMPTY_COMPANY_SHEET, PREVIOUS_SHEET_PATCH, "admin");
  if (!r.ok) throw new Error(`voice-try previous seed: invalid company sheet (${r.fields.join(", ")})`);
  return { companySheet: r.sheet, instructions: PREVIOUS_INSTRUCTIONS, business: r.business };
}

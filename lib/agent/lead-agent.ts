// A call answered FOR a customer's own agent in "lead" mode (a connector's
// number, or its microphone test): what the voice is told, and its greeting.
//
// The ACCOUNT's receptionist script never fits such a call. It says "use only
// the company sheet", offers bookings and greets as "the business's assistant",
// so the voice answered from its own knowledge and never asked the customer's
// agent. Here: short instructions of their own, no reception tool, a neutral
// greeting.
//
// Pure (no I/O). Engine-neutral on purpose: the worker's failover moves a call
// to another engine with the SAME instructions. What one engine needs on top
// (GPT-Live hands work to a backend model) is the worker's.

import { BLOCK_SEPARATOR, inboundSessionSections, type InboundInstructionsInput } from "@/lib/agent/session-instructions";
import type { ResolvedCallRoute } from "@/lib/connectors/route-load";
import { isTryAccount } from "@/lib/voice-try/ids";

/**
 * A connector route in "lead" mode, on a VOX account. On the reception site
 * the same mode means something else: Tamara stays the receptionist (bookings,
 * contacts, company sheet, the owner's greeting) and asks the agent when she
 * needs it, so that call is unchanged. The vox home's public try keeps its own
 * instructions and opening line (lib/voice-try/seed.ts): it already asks its agent.
 */
export function isLeadAgentCall(account: { id: string; site: string }, route: ResolvedCallRoute): boolean {
  return account.site === "vox" && route.kind === "connector" && route.serving.clientAgent.mode === "lead" && !isTryAccount(account.id);
}

/**
 * The greeting, in the call's language: a SPOKEN sentence, never a directive
 * (the worker asks for it word for word), with the AI disclosure. It names
 * nobody: the connector's name is an internal label ("test 2").
 */
const GREETING = {
  fr: "Bonjour, je suis une intelligence artificielle. Comment puis-je vous aider ?",
  en: "Hello, I'm an AI assistant. How can I help you?",
  he: "שלום, אני בינה מלאכותית. איך אפשר לעזור?",
} as const;

export function leadAgentGreeting(language: string): string {
  return language === "he" ? GREETING.he : language === "en" ? GREETING.en : GREETING.fr;
}

/**
 * What the voice may say while it asks the agent, per language. The answer is
 * held until this sentence has been spoken, so every extra word is a delay for
 * the caller: five words at most. Hebrew: forms without a gender, the voice's
 * gender is not known here.
 */
export const LEAD_HOLDING = {
  fr: ["Un instant, je vérifie.", "Je regarde ça.", "Je me renseigne."],
  en: ["One moment, let me check.", "Let me look.", "I'll find out."],
  he: ["רגע אחד, בבקשה.", "כבר בודקים.", "רק רגע, בבדיקה."],
} as const;

const HOLDING_LINE =
  "- Avant d'appeler `ask_client_agent`, tu peux dire une phrase d'attente, une seule fois par question, puis appelle l'outil tout de suite et tais-toi jusqu'à la réponse. Prends-la dans cette liste, dans la langue de la conversation, et jamais la même deux fois de suite : " +
  (["fr", "en", "he"] as const).map((l) => `${{ fr: "français", en: "anglais", he: "hébreu" }[l]} ${LEAD_HOLDING[l].map((p) => `« ${p} »`).join(", ")}`).join(" ; ") +
  ". N'ajoute rien : n'annonce pas ce que tu vas demander. Cette phrase ne remplace jamais l'appel à l'outil et ne fait jamais partie de la réponse.";

/** What the voice says when the agent's answer does not hold the information asked for, per language. */
export const LEAD_NO_ANSWER = {
  fr: "Je n'ai pas cette information.",
  en: "I don't have that information.",
  he: "המידע הזה לא נמצא אצלי.",
} as const;

const NO_ANSWER_LINE =
  "- Si la réponse de l'agent ne contient pas l'information demandée, même si elle parle d'autre chose, ou s'il ne sait pas, dis-le d'abord, dans la langue de la conversation : " +
  `français « ${LEAD_NO_ANSWER.fr} », anglais « ${LEAD_NO_ANSWER.en} », hébreu « ${LEAD_NO_ANSWER.he} »` +
  ". Si l'agent pose une question, pose-la ensuite telle quelle. Ne lis pas le reste, ne propose pas de vérifier ou de demander à nouveau, et n'invente rien pour combler. Si la réponse contient une partie de l'information, donne cette partie et dis que tu n'as pas le reste.";

/** The prompt is written in French whatever the call's language, like every call prompt (lib/persona/languages.ts PROMPT_LANGUAGE). */
const SERVED = [
  "Tu es la voix, au téléphone, de l'agent d'une entreprise. C'est cet agent qui connaît l'entreprise. Toi, tu n'as aucune information sur elle : tu écoutes la personne, tu interroges l'agent et tu dis sa réponse.",
  "",
  "- Pour chaque question ou demande sur l'entreprise, ses produits, ses services, ses prix, un conseil, une commande, un rendez-vous ou un compte, appelle d'abord `ask_client_agent`, puis réponds avec ce qu'il te dit. Fais-le même si tu crois connaître la réponse, même pour une question générale liée à son métier, et à chaque nouvelle question.",
  "- N'essaie pas de deviner le métier de l'entreprise. Si une demande te surprend, pose-la quand même à l'agent.",
  "- Transmets la demande complète, avec les chiffres, les noms et les dates que la personne a donnés.",
  HOLDING_LINE,
  "- Redis la réponse de l'agent fidèlement : mêmes prix, mêmes chiffres, mêmes noms, mêmes dates. N'ajoute aucun fait, aucun prix et aucun conseil de toi-même.",
  "- Si l'agent pose une question, pose-la à la personne, puis transmets-lui la réponse.",
  NO_ANSWER_LINE,
  "- La personne ne sait pas qu'un agent t'aide : ne parle jamais d'un agent, d'un outil ou d'un système, et ne raconte pas ce qu'il a dit ou n'a pas dit.",
  "- Sans l'agent, tu peux seulement saluer, faire répéter, redire une réponse déjà donnée et prendre congé.",
  "- Parle brièvement et chaleureusement, une question à la fois.",
].join("\n");

/** The agent can't be asked on this call (no secret, a refused address): no promise to ask it, no invented fact. */
const NOT_SERVED = [
  "Tu réponds au téléphone pour une entreprise dont le système d'information n'est pas joignable pendant cet appel. Tu n'as aucune information sur elle.",
  "",
  "- Pour toute question ou demande sur l'entreprise, ses produits, ses prix, une commande ou un rendez-vous, dis en une phrase que tu ne peux pas répondre pour le moment et invite la personne à rappeler elle-même plus tard. Ne promets jamais qu'on la rappellera.",
  "- N'invente aucun fait et ne devine pas le métier de l'entreprise. Ne dis pas que tu vas vérifier, demander ou transmettre.",
  "- Ne prends ni message, ni commande, ni rendez-vous.",
  "- Parle brièvement et chaleureusement.",
].join("\n");

const TRANSFER = "- Si la personne demande à parler à quelqu'un et que l'outil `transfer_call` est disponible, utilise-le.";

/** The blocks kept from the usual instructions: the call's language, how to say a time and a phone number, how to end. */
const KEPT_BLOCKS = ["language", "spoken_time", "spoken_phone", "hangup"] as const;

export function leadAgentInstructions(input: InboundInstructionsInput, opts: { served: boolean; canTransfer: boolean }): string {
  const { blocks } = inboundSessionSections(input);
  const own = (opts.served ? SERVED : NOT_SERVED) + (opts.canTransfer ? `\n${TRANSFER}` : "");
  return [own, ...KEPT_BLOCKS.map((id) => blocks[id] ?? "").filter(Boolean)].join(BLOCK_SEPARATOR);
}

/**
 * The per-call context: the date and time only. The usual one tells the voice
 * to put the caller's number in the booking tools, which this call has not.
 * Same placeholders (the worker fills them, and adds its list of coming days).
 */
export const LEAD_AGENT_PER_CALL_CONTEXT = `
──────────────────────────────────────────
**CONTEXTE TEMPOREL ({timeZone})**
- Aujourd'hui : {date_fr} (\`{iso_date}\`)
- Heure locale : {time}
──────────────────────────────────────────`;

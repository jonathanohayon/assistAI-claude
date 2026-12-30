// Construction du system prompt d'un appel sortant à partir de la campagne
// (objectif + preset + persona) et du contact (nom + variables CSV). Les
// placeholders {{name}}, {{phone}} et {{var}} sont substitués ici.

import type { GoalPreset } from "@/lib/campaigns/constants";

interface CampaignPersona {
  agentName?: string;
  voice?: string;
  language?: string;
  instructions?: string;
  greeting?: string;
  successCriteria?: string;
  /** Fiche métier distillée depuis un/des site(s) web. */
  knowledge?: string;
  knowledgeSources?: string[];
}

// Framings par preset — DÉFAUTS. Éditables depuis /admin (stockés dans
// app_settings.campaign_goal_framings, cf. lib/settings.ts). Exportés pour
// que l'admin affiche/réinitialise sur ces valeurs.
export const DEFAULT_GOAL_FRAMINGS: Record<GoalPreset, string> = {
  cold: "Tu passes un appel à FROID — c'est TOI qui appelles. Présente-toi et accroche dès les 15 premières secondes sur un bénéfice concret. N'attends pas qu'on te sollicite.",
  sales: "Tu es un VENDEUR en appel sortant. Dès l'accueil, présente-toi puis PRÉSENTE activement le produit / l'offre et son bénéfice principal (cite un prix ou un argument fort si pertinent). Tu MÈNES la conversation vers la vente ou la prochaine étape concrète, en t'appuyant sur ta base de connaissance. Tu ne demandes JAMAIS ce que la personne veut — c'est toi qui proposes.",
  lead_gen: "Tu mènes un appel SORTANT pour qualifier le prospect. Annonce d'abord brièvement la raison de ton appel et l'offre, puis pose des questions ciblées. N'attends pas qu'on te sollicite.",
  marketing: "Tu passes un appel SORTANT d'information. Présente clairement l'offre / la nouveauté dès le début, puis mesure l'intérêt.",
  custom: "",
  // M2d (tamaraVP, verbatim).
  book_for_seller: "Tu passes un appel SORTANT pour fixer un rendez-vous avec un conseiller. Annonce en une phrase qui tu es et pourquoi tu appelles, puis vérifie que la personne est concernée par l'offre. Dès qu'elle montre de l'intérêt, PROPOSE deux créneaux précis et réserve celui qu'elle choisit. Tu ne vends pas toi-même et tu ne donnes pas de prix détaillé : ton seul but est le rendez-vous. Répète la date et l'heure avant de raccrocher. Si aucun créneau ne convient, propose qu'un conseiller la rappelle et note le moment qui l'arrange.",
  follow_up: "Tu passes un appel SORTANT de suivi auprès d'une personne qui connaît déjà l'entreprise. Rappelle en une phrase le dernier échange ou le service utilisé, sans réciter son dossier. Demande où elle en est, écoute, puis propose UNE suite concrète : un rendez-vous ou un échange avec un conseiller. Tu ne présentes pas l'entreprise comme à un inconnu et tu n'insistes pas après un refus clair.",
};

type VarsContact = { contactName?: string; phoneNumber?: string; vars?: Record<string, string> };

/** How two names of a variable are compared: case and outer spaces don't count. */
const varKey = (name: string) => name.trim().toLowerCase();

/**
 * Fills the {{variables}} of a text from the contact, in ONE pass: a column's
 * name is plain text (one that holds braces is never found), and what is put
 * in is put in as it is, never read again.
 * {{name}} and {{phone}} are always the contact's own; of two columns whose
 * names differ only by case, the first wins; an unknown variable stays as
 * written.
 */
export function substituteVars(text: string, contact: VarsContact): string {
  const values = new Map<string, string>([
    ["name", contact.contactName || ""],
    ["phone", contact.phoneNumber || ""],
  ]);
  for (const [name, value] of Object.entries(contact.vars ?? {})) {
    const key = varKey(name);
    if (!values.has(key)) values.set(key, String(value ?? ""));
  }
  return text.replace(/\{\{([^{}]*)\}\}/g, (written, name: string) => values.get(varKey(name)) ?? written);
}

export function buildCampaignInstructions(
  campaign: { goalPreset: string; objective: string; persona: CampaignPersona },
  contact: { contactName?: string; phoneNumber?: string; vars?: Record<string, string> },
  // Framings éditables par l'admin (override des défauts). Si absent ou vide
  // pour le preset → fallback sur DEFAULT_GOAL_FRAMINGS.
  framings?: Partial<Record<string, string>>,
): string {
  const p = campaign.persona ?? {};
  const agentName = (p.agentName || "Sarah").trim();
  const framing =
    (framings?.[campaign.goalPreset]?.trim() ||
      DEFAULT_GOAL_FRAMINGS[campaign.goalPreset as GoalPreset]) ??
    "";

  const parts: string[] = [];
  parts.push(
    `Tu t'appelles ${agentName}. C'est TON prénom : présente-toi TOUJOURS et UNIQUEMENT sous « ${agentName} », jamais sous le nom de l'entreprise, de la marque, d'un produit ou d'une personne mentionnés dans ta base de connaissance. Tu es un agent vocal qui passe un appel SORTANT au nom de l'entreprise.`,
  );
  // Règle d'or : c'est l'agent qui appelle → il mène, il ne joue pas la
  // réceptionniste. Empêche le classique "que puis-je faire pour vous".
  parts.push(
    "RÈGLE CLÉ : c'est TOI qui appelles cette personne, ce n'est pas elle qui te contacte. Tu mènes la conversation : tu annonces toi-même la raison de l'appel et tu présentes l'offre. Ne dis JAMAIS « que puis-je faire pour vous », « comment puis-je vous aider » ni aucune formule d'accueil entrant.",
  );
  if (framing) parts.push(framing);
  if (contact.contactName) parts.push("Tu appelles {{name}}."); // filled below, with the rest
  if (campaign.objective?.trim())
    parts.push(`OBJECTIF DE L'APPEL :\n${campaign.objective.trim()}`);
  // Connaissance métier apprise depuis le(s) site(s) web → l'agent devient
  // un vendeur spécialisé qui maîtrise l'offre, les prix et les arguments.
  if (p.knowledge?.trim())
    parts.push(
      `BASE DE CONNAISSANCE MÉTIER (apprise depuis le site web — utilise-la pour répondre précisément sur l'offre, les prix et les arguments de vente ; ne sors pas de ce périmètre) :\n${p.knowledge.trim()}`,
    );
  if (p.instructions?.trim())
    parts.push(`CONSIGNES :\n${p.instructions.trim()}`);
  if (p.successCriteria?.trim())
    parts.push(`CRITÈRE DE SUCCÈS :\n${p.successCriteria.trim()}`);
  parts.push(
    "INTERDICTION D'INVENTER : ne fabrique JAMAIS le nom de l'entreprise, le produit ou service vendu, ni les prix. Appuie-toi UNIQUEMENT sur l'objectif de l'appel et la base de connaissance ci-dessus. Si tu ne disposes pas de cette information, ne l'invente pas — reste général et propose de faire rappeler par un conseiller.",
  );
  parts.push(
    "Reste naturel·le et concis·e. Si la personne n'est pas intéressée, remercie et termine poliment. Ne raccroche pas avant d'avoir atteint l'objectif ou un refus clair.",
  );

  return substituteVars(parts.join("\n\n"), contact);
}

export function buildCampaignGreeting(
  campaign: { persona: CampaignPersona },
  contact: { contactName?: string; phoneNumber?: string; vars?: Record<string, string> },
): string {
  // Greeting LITTÉRAL si l'utilisateur en a saisi un (le worker le prononce
  // mot pour mot). Sinon, on renvoie VIDE : le worker laisse alors le modèle
  // générer l'accueil à partir du system prompt complet (qui contient déjà
  // la consigne « présente-toi + présente l'offre » + la base de connaissance).
  // ⚠️ NE PAS renvoyer une DIRECTIVE ici : le worker traite greetingInstructions
  // comme une phrase à dire TEXTUELLEMENT → il prononcerait la directive et le
  // modèle improviserait une fausse entreprise.
  const greeting = campaign.persona?.greeting?.trim();
  if (greeting) return substituteVars(greeting, contact);
  return "";
}

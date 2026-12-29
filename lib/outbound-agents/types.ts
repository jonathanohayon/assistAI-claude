// DTOs partagés entre les composants client (workspace Appels sortants) et les
// routes API des agents sortants réutilisables. CLIENT-SAFE. The voice travels
// as its SLUG (« liat », issue #666): the routes map it to the stored OpenAI
// voice name and back (lib/voice/voice-slugs.ts).
import { DEFAULT_VOICE_SLUG } from "@/lib/voice/public";

export type AgentNotifications = { whatsapp?: string; email?: string };
export type AgentChannels = { phone?: boolean; whatsappVoice?: boolean };
export type AgentPersonality = {
  vitesse?: number;
  creativite?: number;
  reactivite?: number;
};

export type OutboundAgentDTO = {
  id: string;
  userId: string;
  name: string;
  agentName: string;
  voice: string;
  language: string;
  instructions: string;
  greeting: string;
  knowledge: string;
  knowledgeSources: string[];
  notifications: AgentNotifications;
  channels: AgentChannels;
  personality: AgentPersonality;
  noiseReductionLevel: number;
  createdAt: string;
  updatedAt: string;
  /** Made in the call-centres app: shown here, edited there. Absent on every other agent. */
  managedInApp?: true;
};

// L'agent enrichi du nombre de campagnes qui l'utilisent (pour avertir avant
// suppression / afficher l'usage dans la liste).
export type OutboundAgentListItem = OutboundAgentDTO & { campaignCount: number };

// Draft d'édition d'un agent (création ou modification). Mêmes champs que le
// DTO, sans les métadonnées serveur.
export type OutboundAgentDraft = {
  id?: string;
  name: string;
  agentName: string;
  voice: string;
  language: string;
  instructions: string;
  greeting: string;
  knowledge: string;
  knowledgeSources: string[];
  notifications: AgentNotifications;
  channels: AgentChannels;
  personality: AgentPersonality;
  noiseReductionLevel: number;
};

export function emptyAgentDraft(language: string, name = ""): OutboundAgentDraft {
  return {
    name,
    agentName: "Sarah",
    voice: DEFAULT_VOICE_SLUG,
    language: language || "fr",
    instructions: "",
    greeting: "",
    knowledge: "",
    knowledgeSources: [],
    notifications: {},
    channels: { phone: true },
    personality: { vitesse: 5, creativite: 5, reactivite: 5 },
    noiseReductionLevel: 8,
  };
}

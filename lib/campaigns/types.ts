// DTOs partagés entre les composants client du workspace campagnes et les
// réponses des routes API. CLIENT-SAFE.

import type {
  CallWindow,
  CampaignStatus,
  ContactStatus,
  ExtractionField,
  GoalPreset,
  RetryRules,
} from "./constants";
import type { CapturedView } from "./capture";

export type CampaignStats = {
  total: number;
  queued: number;
  inFlight: number;
  done: number;
  connected: number;
  conversion: number;
};

export type CampaignDTO = {
  id: string;
  userId: string;
  name: string;
  goalPreset: GoalPreset;
  objective: string;
  status: CampaignStatus;
  fromNumber: string;
  // Agent sortant réutilisable associé (source de la persona au runtime).
  agentId: string | null;
  successCriteria: string;
  extractionSchema: ExtractionField[];
  concurrency: number;
  retryRules: RetryRules;
  callWindow: CallWindow;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  /** Made in the call-centres app: shown here, and paused here, no more. */
  managedInApp?: true;
  /** Of such a campaign: an admin paused it, and only an admin lets it be resumed. */
  pausedByAdmin?: boolean;
};

export type CampaignListItem = CampaignDTO & { stats: CampaignStats };

export type CampaignContactDTO = {
  id: string;
  campaignId: string;
  phoneNumber: string;
  contactName: string;
  vars: Record<string, string>;
  status: ContactStatus;
  attempts: number;
  createdAt: string;
};

export type CampaignCallDTO = {
  id: string;
  campaignId: string;
  contactId: string;
  phoneNumber: string;
  outcome: string;
  disposition: string;
  sentiment: string;
  summary: string;
  transcript: Array<{ role: "user" | "assistant"; text: string }>;
  /** Public shape only (publicExtracted): {} = no capture, null = pending/unrecognised. */
  extracted: Record<string, never> | CapturedView;
  durationSeconds: number;
  createdAt: string;
};

// Draft d'édition d'une campagne (création ou modification).
export type CampaignDraft = {
  id?: string;
  name: string;
  goalPreset: GoalPreset;
  objective: string;
  fromNumber: string;
  // Agent associé (remplace la persona embarquée). null = aucun choisi.
  agentId: string | null;
  successCriteria: string;
  extractionSchema: ExtractionField[];
  concurrency: number;
  retryRules: RetryRules;
  callWindow: CallWindow;
};

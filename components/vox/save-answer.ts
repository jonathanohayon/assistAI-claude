// The agent page's one save button, two resources (« Réglages », « Voix et style »): when one of them is refused, ONE
// message under the button says which half is saved, which is not, and what to do next (PM 25/12, point 22). Never
// « enregistrés » and « n'a pas abouti » side by side. Pure, client-safe.
import type { VoiceAnswer } from "./voice-dirty";

export type AgentAnswer = { kind: "saved" } | { kind: "refused"; refused: string } | null;

/** The message, piece by piece, in the order it is read. */
export type SavePart =
  /** A key under account.agent.halves. */
  | { half: "settingsSaved" | "settingsNot" | "voiceSaved" | "voiceNot" }
  /** The agent's own refusal (its sentence, and its link when it has one). */
  | { agent: string }
  /** The voice's sentence (a key under Vox). */
  | { voice: string; signedOut: boolean }
  /** No reason of its own: « Réessayez dans un instant. » */
  | { retry: true };

const NO_REASON = "generic";

/** Null: nothing refused, or only one half has answered; each half then speaks for itself, as before. */
export function saveAnswer(agent: AgentAnswer, voice: VoiceAnswer | null): SavePart[] | null {
  if (!agent || !voice || (agent.kind === "saved" && voice.kind === "saved")) return null;
  const agentWhy: SavePart[] = agent.kind === "saved" ? [] : [agent.refused === NO_REASON ? { retry: true } : { agent: agent.refused }];
  const voiceWhy: SavePart[] =
    voice.kind === "saved" ? [] : voice.general ? [{ retry: true }] : voice.key ? [{ voice: voice.key, signedOut: voice.signedOut }] : [];
  if (agent.kind === "saved") return [{ half: "settingsSaved" }, { half: "voiceNot" }, ...voiceWhy];
  if (voice.kind === "saved") return [{ half: "voiceSaved" }, { half: "settingsNot" }, ...agentWhy];
  // Both refused: the same reason once, at the end; two reasons, each right after its own half.
  const same = (agent.refused === NO_REASON && voice.general) || (agent.refused === "signed_out" && voice.signedOut);
  return same ? [{ half: "settingsNot" }, { half: "voiceNot" }, ...agentWhy] : [{ half: "settingsNot" }, ...agentWhy, { half: "voiceNot" }, ...voiceWhy];
}

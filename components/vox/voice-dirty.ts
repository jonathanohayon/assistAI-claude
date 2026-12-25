"use client";
// The agent page's ONE save bar (VP 16/12): the voice module has no save button; « Voix et style »
// (components/voice-module-adapters/VoxVoiceSection.tsx, drawn inside AgentEditor) reports its unsaved state and its
// save() here, and the editor's bar saves the agent AND the voice. The editor provides the setter; the section
// reports its handle (null again when it goes away). No provider = nothing.
import { createContext, useContext, useEffect } from "react";

import type { ConnectorMode } from "@/lib/connectors/types";

/** The voice save's last answer. `key`: its sentence under Vox (null: said on the refused controls); `general`: no reason of its own. */
export type VoiceAnswer = { kind: "saved" } | { kind: "refused"; key: string | null; general: boolean; signedOut: boolean };

/** What the voice section hands the editor's bar. */
export type VoiceSaveHandle = {
  /** Unsaved changes on screen (the « Modifications non enregistrées » marker). */
  dirty: boolean;
  /** There is a body to send (a language with no voice picked: dirty, but nothing savable). */
  canSave: boolean;
  /** A voice save is in flight. */
  busy: boolean;
  /** The last save's answer, until an edit clears it. */
  answer: VoiceAnswer | null;
  /** This drawing of the section: one that goes away and comes back is another one, and counts its saves from 0. */
  section: object;
  /** How many saves this section has finished: the bar waits for the report that carries its save's answer. */
  saves: number;
  /** The voice PATCH (ifMatch, the 409 handling: voice-style-client.ts) and its answer; null = nothing sent. */
  save: () => Promise<VoiceAnswer | null>;
  /** The section's edits were put back on arrival (./unsaved-memory.ts) and are still unsaved. */
  restored?: boolean;
  /** Back to the saved values. */
  discard?: () => void;
};

export const VoiceSaveReport = createContext<((handle: VoiceSaveHandle | null) => void) | null>(null);

export function useReportVoiceSave(handle: VoiceSaveHandle): void {
  const report = useContext(VoiceSaveReport);
  const { dirty, canSave, busy, answer, section, saves, save, restored, discard } = handle;
  useEffect(() => {
    report?.({ dirty, canSave, busy, answer, section, saves, save, restored, discard });
  }, [report, dirty, canSave, busy, answer, section, saves, save, restored, discard]);
  useEffect(() => () => report?.(null), [report]);
}

/** True: the bar says the voice's answer with the agent's, so the section's own line stays empty (./save-answer.ts). */
export const VoiceAnswerAtBar = createContext(false);

/**
 * The agent's role as the editor's role select holds it NOW (its draft, unsaved included): « Voix et style » reacts
 * live (lend-voice hides the voice controls, VP 16/12 stopgap). No provider = null (the section reads "lead").
 */
export const VoiceAgentRole = createContext<ConnectorMode | null>(null);

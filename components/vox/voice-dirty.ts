"use client";
// The agent page's ONE save bar (VP 16/12): the voice module has no save button; « Voix et style »
// (components/voice-module-adapters/VoxVoiceSection.tsx, drawn inside AgentEditor) reports its unsaved state and its
// save() here, and the editor's bar saves the agent AND the voice. The editor provides the setter; the section
// reports its handle (null again when it goes away). No provider = nothing.
import { createContext, useContext, useEffect } from "react";

import type { ConnectorMode } from "@/lib/connectors/types";

/** What the voice section hands the editor's bar. */
export type VoiceSaveHandle = {
  /** Unsaved changes on screen (the « Modifications non enregistrées » marker). */
  dirty: boolean;
  /** There is a body to send (a language with no voice picked: dirty, but nothing savable). */
  canSave: boolean;
  /** A voice save is in flight. */
  busy: boolean;
  /** The voice PATCH (ifMatch, the 409 handling: voice-style-client.ts); true = the server stored it. */
  save: () => Promise<boolean>;
};

export const VoiceSaveReport = createContext<((handle: VoiceSaveHandle | null) => void) | null>(null);

export function useReportVoiceSave(handle: VoiceSaveHandle): void {
  const report = useContext(VoiceSaveReport);
  const { dirty, canSave, busy, save } = handle;
  useEffect(() => {
    report?.({ dirty, canSave, busy, save });
  }, [report, dirty, canSave, busy, save]);
  useEffect(() => () => report?.(null), [report]);
}

/**
 * The agent's role as the editor's role select holds it NOW (its draft, unsaved included): « Voix et style » reacts
 * live (lend-voice hides the voice controls, VP 16/12 stopgap). No provider = null (the section reads "lead").
 */
export const VoiceAgentRole = createContext<ConnectorMode | null>(null);

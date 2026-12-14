"use client";
// The agent page's header says « the test uses the saved voice » while
// « Voix et style » (VoiceStyleBlock, drawn inside AgentEditor) has unsaved
// changes (VP 14/12). The editor provides the setter; the block reports its
// own dirty flag (false again when it goes away). No provider = nothing.
import { createContext, useContext, useEffect } from "react";

export const VoiceDirtyReport = createContext<((dirty: boolean) => void) | null>(null);

export function useReportVoiceDirty(dirty: boolean): void {
  const report = useContext(VoiceDirtyReport);
  useEffect(() => {
    report?.(dirty);
  }, [report, dirty]);
  useEffect(() => () => report?.(false), [report]);
}

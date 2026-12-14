"use client";

// « Tester au micro »'s ONE mount (vox-mic-test-mount): MicTest on the live
// transport for this connector. The agent page renders it ONLY when the
// server switch VOX_MIC_TEST=on (read on the server, never NEXT_PUBLIC) and
// the session is the tenant's own; otherwise nothing.
// VP 14/12 (PR 4b): it sits in the page's ultramarine HEADER (AgentEditor's
// `micTest` slot), no longer in « Voix et style », and it speaks with the
// SAVED voice and style: the profile is {} (the saved voice, as the mic route
// reads it), never the voice block's unsaved draft. The header says so when
// that block has unsaved changes.
import { useMemo } from "react";

import { createLiveMicTransport } from "./mic-transport";
import { MicTest, type MicTestMode } from "./MicTest";
import type { MicProfile } from "./VoiceStyleBlock";

/** The saved voice and style: no edited key. */
export const SAVED_MIC_PROFILE: MicProfile = {};

export function AgentMicTest({ connectorId, mode }: { connectorId: string; mode: MicTestMode }) {
  const transport = useMemo(() => createLiveMicTransport<MicProfile>(connectorId), [connectorId]);
  return <MicTest transport={transport} profile={SAVED_MIC_PROFILE} mode={mode} />;
}

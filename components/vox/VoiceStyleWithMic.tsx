"use client";

// « Voix et style » WITH « Tester au micro »: the block, its mic slot filled
// with MicTest on the live transport for this connector. The agent page
// renders this ONLY when the server switch VOX_MIC_TEST=on (read on the
// server, never NEXT_PUBLIC) and the session is the tenant's own; otherwise it
// renders the plain VoiceStyleBlock, as before.
// The mic test sends what « Enregistrer la voix » would send: the block hands
// its edited profile to the slot.
import { useMemo } from "react";

import { createLiveMicTransport } from "./mic-transport";
import { MicTest, type MicTestMode } from "./MicTest";
import type { VoiceEditProfile } from "./voice-style-draft";
import { VoiceStyleBlock, type VoiceStyleBlockProps } from "./VoiceStyleBlock";

export function VoiceStyleWithMic({ mode, ...block }: Omit<VoiceStyleBlockProps, "micTest"> & { mode: MicTestMode }) {
  const transport = useMemo(() => createLiveMicTransport<VoiceEditProfile>(block.connectorId), [block.connectorId]);
  return <VoiceStyleBlock {...block} micTest={(profile) => <MicTest transport={transport} profile={profile} mode={mode} />} />;
}

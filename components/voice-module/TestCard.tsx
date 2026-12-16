"use client";

// STUB (owned by the mic sub-agent): the « Tester en direct » card + its conversation box, driven by the site's
// startTest() (VoiceTestSession: the server's limit, lines, state, stop).
import type { VoiceModuleLocale, VoiceTestSession } from "./types";

export interface TestCardProps {
  locale: VoiceModuleLocale;
  startTest: () => Promise<VoiceTestSession>;
  disabled?: boolean;
  note?: React.ReactNode;
}

export function TestCard(_props: TestCardProps) {
  return null;
}

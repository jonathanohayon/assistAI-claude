// THE ONLY door to the TEST-ONLY fake mic transport (./test-fake-transport.ts), used by the browser harness to drive
// the test card through its live states without a room or a call (run-browser-suites.mjs --voice-fake).
//
// The door is a CODE constant, false in this tree, read in THIS module only:
//   - no env var, no window flag, no query param: nothing a page script or a deploy setting can flip;
//   - `if (VOICE_TEST_FAKE)` on a module-local `false` is folded by the bundler, so the dynamic import below and the
//     fake module are NOT in the build (measured on Next 16.4.6 / Turbopack: a module-local `false` drops the
//     import(); an IMPORTED const, or an unset NEXT_PUBLIC_ env var, does NOT and ships the chunk);
//   - the harness builds its fake app from a THROWAWAY COPY of the checkout with the line below flipped to true
//     (scripts/lib/voice-fake-app.mjs voiceFakeFlippedOn: the OFF line found exactly once, else it throws).
// Guards: scripts/tests/voice-fake-gate.test.ts (the constant is false, the only import of the fake is the guarded
// dynamic one below, the factories return the real transport; presence: a flipped copy returns the fake), and the
// build scan scripts/check-voice-fake-absent.mjs (no trace of the fake's marker in a build; planted → RED), run on
// every standalone browser run's own build.
import type { VoiceModuleDraft, VoiceTestSession, VoiceTestStartOptions } from "../voice-module/types";

export type StartTest = (draft?: VoiceModuleDraft, options?: VoiceTestStartOptions) => Promise<VoiceTestSession>;

const VOICE_TEST_FAKE: boolean = false;

/** The site's real startTest, untouched (always, in this tree); the fake only in the harness's flipped copy. */
export function withTestFake(site: "vox" | "reception", real: StartTest): StartTest {
  if (VOICE_TEST_FAKE) return async (draft, options) => (await import("./test-fake-transport")).fakeStartTest(site, draft, options);
  return real;
}

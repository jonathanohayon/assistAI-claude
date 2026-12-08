// The session config's microphone-test entry (lib/live-test/voice-test-call.ts
// inboundTestVoice, what lib/agent/session-config/inbound.ts calls before the
// call's language), FAIL-OPEN (VP 08/12, #598):
//   (a) no marker → the resolution is NEVER called (a throwing stub proves
//       it), null: every non-test call builds today's config;
//   (b) a marker and the resolution throwing / rejecting → null: the SAVED
//       voice is served, never a failed config;
//   (c) a marker and a resolution → its result, passed the session's args.
// The same paths through the real buildInboundConfig: voice-test-config-db §8.
// Run with:  npx tsx scripts/tests/inbound-test-voice-fail-open.test.ts

import assert from "node:assert/strict";

import { inboundTestVoice, type VoiceTestResolution } from "../../lib/live-test/voice-test-call";
import type { AppliedTestProfile, VoiceTestMarker } from "../../lib/live-test/voice-test-profile";

const ARGS = { userId: "00000000-0000-4000-8000-00000000a001", routedConnectorId: "00000000-0000-4000-8000-00000000c001" };
const MARKER: VoiceTestMarker = { connectorId: ARGS.routedConnectorId, profile: { style: { speed: 3 } } };

async function main() {
  // (a) No marker: never called.
  let calls = 0;
  const throwing: VoiceTestResolution = async () => {
    calls++;
    throw new Error("mock resolution failure");
  };
  assert.equal(await inboundTestVoice(null, ARGS, throwing), null);
  assert.equal(calls, 0, "no marker: the resolution is never entered");
  console.log("ok: a. no marker → null, the resolution never called");

  // (b) A marker, the resolution throwing (sync throw inside an async fn, a rejection, a non-Error throw).
  assert.equal(await inboundTestVoice(MARKER, ARGS, throwing), null, "a throw → the saved voice");
  assert.equal(calls, 1);
  const rejecting: VoiceTestResolution = () => Promise.reject(new TypeError("mock rejection"));
  assert.equal(await inboundTestVoice(MARKER, ARGS, rejecting), null, "a rejection → the saved voice");
  const throwsValue: VoiceTestResolution = () => {
    throw "mock non-error";
  };
  assert.equal(await inboundTestVoice(MARKER, ARGS, throwsValue), null, "a synchronous non-Error throw → the saved voice");
  console.log("ok: b. a marker + a throwing / rejecting resolution → null (the saved voice), never a throw");

  // (c) A marker and a resolution: its result, with the session's args and the marker.
  const value = { v2: {}, v1: {}, tenantKeys: {} } as unknown as AppliedTestProfile;
  let seen: unknown = null;
  const ok: VoiceTestResolution = async (args) => {
    seen = args;
    return value;
  };
  assert.equal(await inboundTestVoice(MARKER, ARGS, ok), value);
  assert.deepEqual(seen, { ...ARGS, marker: MARKER });
  console.log("ok: c. a marker → the resolution's result, given the marker and the session's args");
  console.log("ALL INBOUND TEST-VOICE FAIL-OPEN TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

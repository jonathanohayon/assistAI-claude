// What the call-centres app reads before a save, without a database: the
// options and the voices.
// The routes: scripts/call-centres-reads-db.sh.
// Mock data only. Run with:  npx tsx scripts/tests/call-centres-reads.test.ts
import assert from "node:assert/strict";

import { checkAgentInput } from "../../lib/call-centres-api/agent-input";
import { MAX_TRIES, OPTIONS } from "../../lib/call-centres-api/options";
import { VOICES } from "../../lib/call-centres-api/voices";
import { normalizeRetryRules } from "../../lib/campaigns/validate";
import { VOICE_DISPLAY_NAMES } from "../../lib/voice/display-names";
import { RECOMMENDED_VOICE_SLUGS, VOICE_SLUGS } from "../../lib/voice/public";
import { sale, VOICE } from "./lib/call-centres-agent-samples";

// ── Options: the app's contract, written out ────────────────────────────
{
  assert.deepEqual(OPTIONS, {
    availableGoals: ["qualification"],
    languages: ["fr", "en"],
    maxTries: 4,
    maxCaptureFields: 20,
    maxImportRows: 5000,
    callingLimits: {
      days: [1, 2, 3, 4, 5],
      windows: [
        { startMinute: 600, endMinute: 780 },
        { startMinute: 840, endMinute: 1200 },
      ],
      lastCallMarginMinutes: 5,
    },
    outcomes: ["pending", "calling", "reached", "qualified", "refused", "no_answer", "failed"],
    opening: null,
  });
  assert.equal(OPTIONS.opening, null, "no opening is served yet");
  assert.equal(normalizeRetryRules({ maxAttempts: MAX_TRIES }).maxAttempts, MAX_TRIES, "a campaign can hold the app's maximum");
  assert.equal(normalizeRetryRules({ maxAttempts: 9 }).maxAttempts, 5, "the shared maximum is unchanged");
  // What is offered is what a save takes.
  for (const kind of ["qualification", "meeting", "transfer"]) {
    assert.equal(checkAgentInput(sale({ goal: { kind } })).ok, (OPTIONS.availableGoals as string[]).includes(kind), kind);
  }
  for (const language of ["fr", "en", "he", "es", ""]) assert.equal(checkAgentInput(sale({ language })).ok, (OPTIONS.languages as string[]).includes(language), language);
  console.log("ok: the options are the contract's, and a save takes what they offer");
}

// ── Voices: exactly the ones a save takes ────────────────────────────────
{
  const accepted = (voiceId: string) => checkAgentInput(sale({ voice: { ...VOICE, voiceId } })).ok;
  const slug = (name: string) => name.toLowerCase();
  const listed = VOICES.map((v) => v.id);
  assert.equal(new Set(listed).size, listed.length, "each once");
  // Every id anybody could think of: each named voice, by slug, by name and by our id.
  const candidates = new Set([...Object.keys(VOICE_DISPLAY_NAMES), ...Object.values(VOICE_DISPLAY_NAMES), ...Object.values(VOICE_DISPLAY_NAMES).map(slug), ...VOICE_SLUGS, "unnamed", ""]);
  assert.ok(candidates.size > 100, "presence control");
  assert.deepEqual([...candidates].filter(accepted).sort(), [...listed].sort(), "the voices listed are those a save takes, and no other");
  assert.equal(listed.length, 13);

  assert.deepEqual(VOICES.filter((v) => v.featured).map((v) => v.id), [...RECOMMENDED_VOICE_SLUGS]);
  assert.deepEqual(listed.slice(0, 6), [...RECOMMENDED_VOICE_SLUGS], "the featured ones first");
  assert.deepEqual(VOICES[0], { id: "liat", name: "Liat", gender: "female", featured: true, sampleUrl: null });
  assert.deepEqual(VOICES.at(-1), { id: "judith", name: "Judith", gender: "female", featured: false, sampleUrl: null });
  assert.deepEqual(VOICES.filter((v) => v.gender === "male").map((v) => v.id).sort(), ["adam", "david", "eli", "hugo", "louis", "noam", "paul", "tom"]);
  for (const v of VOICES) {
    assert.equal(slug(v.name), v.id, `${v.id} is shown by its name`);
    assert.equal(v.sampleUrl, null, "no approved public sample exists");
  }
  console.log(`ok: ${listed.length} voices, each accepted by a save, out of ${candidates.size} candidates`);
}

console.log("ALL CALL-CENTRES READS TESTS PASSED");

// What the call-centres app reads, without a database: the options, the
// voices, and how the limits and the path are worked out.
// The routes: scripts/call-centres-reads-db.sh.
// Mock data only. Run with:  npx tsx scripts/tests/call-centres-reads.test.ts
import assert from "node:assert/strict";

import { mayPlaceRealCalls } from "../../lib/call-centres-api/activation";
import { checkAgentInput } from "../../lib/call-centres-api/agent-input";
import { limitsOf } from "../../lib/call-centres-api/limits";
import { MAX_TRIES, OPTIONS } from "../../lib/call-centres-api/options";
import { pathOf } from "../../lib/call-centres-api/path";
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
    opening: {
      fr: "Bonjour, je suis une intelligence artificielle, l’assistant vocal de l’entreprise {company}.",
      en: "Hello, I’m an artificial intelligence, {company}’s voice assistant.",
    },
  });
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

// ── Limits: a trial ends by its date or by its minutes ──────────────────
{
  const NOW = new Date("2026-12-10T09:30:00.250Z");
  const DAY = 86_400_000;
  const at = (ms: number) => new Date(NOW.getTime() + ms);
  const trial = (ms: number, minutesIncluded = 30) => ({ endsAt: at(ms), minutesIncluded });
  assert.deepEqual(limitsOf(trial(7 * DAY), 0, NOW), {
    activation: "trial",
    agentTestConnected: false,
    trial: { state: "active", endsAt: "2026-12-17T09:30:00.250Z", daysLeft: 7 },
    minutes: { includedSeconds: 1800, usedSeconds: 0, leftSeconds: 1800 },
    dialingOpen: false,
    hasCallerNumber: false,
  });
  const NONE = limitsOf(null, 0, NOW);
  assert.deepEqual(NONE.trial, { state: "none", endsAt: null, daysLeft: null });
  assert.deepEqual(NONE.minutes, { includedSeconds: 0, usedSeconds: 0, leftSeconds: 0 });

  // [time to the end, seconds used, state, days left, seconds left]
  const table: [number, number, string, number, number][] = [
    [7 * DAY + 5_000, 0, "active", 7, 1800],
    [7 * DAY - 1, 0, "active", 7, 1800],
    [6 * DAY + 60_001, 0, "active", 7, 1800],
    [6 * DAY + 60_000, 0, "active", 6, 1800],
    [DAY, 1, "active", 1, 1799],
    [DAY - 1, 1799, "active", 1, 1],
    [1, 0, "active", 1, 1800],
    [0, 0, "ended_by_days", 0, 1800],
    [-3 * DAY, 60, "ended_by_days", 0, 1740],
    [3 * DAY, 1800, "ended_by_minutes", 3, 0],
    [3 * DAY, 2400, "ended_by_minutes", 3, 0],
    [-1, 2400, "ended_by_days", 0, 0],
  ];
  for (const [left, used, state, daysLeft, leftSeconds] of table) {
    const l = limitsOf(trial(left), used, NOW);
    assert.deepEqual(l.trial, { state, endsAt: at(left).toISOString(), daysLeft }, `${left} ms, ${used} s`);
    assert.deepEqual(l.minutes, { includedSeconds: 1800, usedSeconds: used, leftSeconds }, `${left} ms, ${used} s`);
  }
  assert.deepEqual(limitsOf(trial(DAY), -5, NOW).minutes, { includedSeconds: 1800, usedSeconds: 0, leftSeconds: 1800 });
  assert.deepEqual(limitsOf(trial(DAY, -1), 0, NOW).minutes, { includedSeconds: 0, usedSeconds: 0, leftSeconds: 0 });
  assert.equal(limitsOf(trial(DAY, 45), 0, NOW).minutes.includedSeconds, 2700, "the minutes stored, not the offer's");
  assert.equal(mayPlaceRealCalls("any"), false, "no account places real calls yet");
  console.log(`ok: limits: ${table.length + 2} trials`);

  // ── Path ───────────────────────────────────────────────────────────────
  const running = limitsOf(trial(DAY), 0, NOW);
  const said = (...args: Parameters<typeof pathOf>) => {
    const { campaignId, steps } = pathOf(...args);
    assert.deepEqual(steps.map((s) => s.step), ["agent", "test_call", "leads", "launch"], "always the four, in order");
    return [campaignId, ...steps.map((s) => (s.state === "locked" ? s.reason : s.state))];
  };
  const C = { id: "c", launched: false, hasLeads: false };
  assert.deepEqual(said(false, running, null), [null, "open", "agent_missing", "agent_missing", "activation_needed"]);
  assert.deepEqual(said(true, running, null), [null, "done", "recommended", "open", "activation_needed"]);
  assert.deepEqual(said(true, running, C), ["c", "done", "recommended", "open", "activation_needed"]);
  assert.deepEqual(said(true, running, { ...C, hasLeads: true }), ["c", "done", "recommended", "done", "activation_needed"]);
  assert.deepEqual(said(true, running, { ...C, hasLeads: true, launched: true }), ["c", "done", "recommended", "done", "done"]);
  // Without its agent, a campaign with contacts still waits for one.
  assert.deepEqual(said(false, running, { ...C, hasLeads: true }), ["c", "open", "agent_missing", "agent_missing", "activation_needed"]);
  assert.equal(said(true, limitsOf(trial(-1), 1800, NOW), null)[2], "trial_ended", "the date before the minutes");
  assert.equal(said(true, limitsOf(trial(DAY), 1800, NOW), null)[2], "minutes_used");
  assert.equal(said(true, NONE, null)[2], "minutes_used", "no trial: no minutes to test with");
  assert.equal(said(true, { ...running, agentTestConnected: true }, null)[2], "done");
  assert.equal(said(true, { ...limitsOf(trial(-1), 0, NOW), agentTestConnected: true }, null)[2], "done", "a test that connected stays done");
  console.log("ok: path: what opens what, and why a step is locked");
}

console.log("ALL CALL-CENTRES READS TESTS PASSED");

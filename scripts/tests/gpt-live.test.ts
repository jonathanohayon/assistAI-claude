// #671 OpenAI GPT-Live, the web side (lib/gpt-live.ts and its hooks):
//   1. the serve decision: GPT-Live ONLY when stored, the account's own
//      reception (no connector, no microphone test of a connector), OpenAI
//      served, and fr / en; every other case → OpenAI as built, with the
//      reason; onGptLive changes `realtimeProvider` only;
//   2. storage: the admin parse accepts "openai_live"; a tenant's is dropped;
//      the VOICE layer reads it as OpenAI; the product / sales overrides refuse
//      it (never every account of a product);
//   3. the write guard: on a GPT-Live account, a voice save that picks no
//      engine (a tenant's, an admin's style / voice edit) KEEPS GPT-Live; an
//      admin who picks an engine leaves it; switching to GPT-Live and back
//      leaves every voice byte as it was;
//   4. the served voice is the account's stored OpenAI voice, which the worker
//      maps (tamara-voice gptLiveOptions): marin / cedar kept, others by
//      gender; never a surprise default;
//   5. Hebrew: an admin save that SETS GPT-Live on a Hebrew account is refused
//      (409 engine_language_unsupported, the existing readable code).
// Pure; mock data only.
// Run with:  npx tsx scripts/tests/gpt-live.test.ts
import assert from "node:assert/strict";

import { gptLiveOptions } from "tamara-voice/engine";

import { engineLanguageSaveRefusal } from "../../lib/engine-language-save";
import { parseEngineOverride } from "../../lib/engine-override";
import { GPT_LIVE, GPT_LIVE_ADMIN_LINE, gptLiveLanguages, gptLiveServeDecision, gptLiveSpeaks, onGptLive } from "../../lib/gpt-live";
import { voicesFor } from "../../lib/realtime";
import { adminOnlyProviderUpdate, effectiveRealtimeProvider, parseRealtimeProvider } from "../../lib/realtime-provider";
import { fromInboundColumns } from "../../lib/voice/adapters";
import { inboundLegacyVoiceUpdates, inboundVoiceConfigUpdates } from "../../lib/voice/route-writes";

let groups = 0;
const ok = (m: string) => {
  groups++;
  console.log(`  ok - ${m}`);
};

// ── 1. The serve decision ────────────────────────────────────────────────
const base = { stored: GPT_LIVE, route: "account" as const, micTest: false, servedEngine: "openai", language: "fr" };
assert.deepEqual(gptLiveServeDecision(base), { live: true });
assert.deepEqual(gptLiveServeDecision({ ...base, language: "en" }), { live: true });
assert.deepEqual(gptLiveServeDecision({ ...base, language: " EN " }), { live: true });
assert.deepEqual(gptLiveServeDecision({ ...base, stored: null }), { live: false, reason: "not_set" });
assert.deepEqual(gptLiveServeDecision({ ...base, stored: "openai" }), { live: false, reason: "not_set" });
assert.deepEqual(gptLiveServeDecision({ ...base, stored: "OPENAI_LIVE" }), { live: false, reason: "not_set" }, "exact stored value only");
assert.deepEqual(gptLiveServeDecision({ ...base, route: "connector" }), { live: false, reason: "connector" });
assert.deepEqual(gptLiveServeDecision({ ...base, micTest: true }), { live: false, reason: "connector" });
assert.deepEqual(gptLiveServeDecision({ ...base, servedEngine: "xai" }), { live: false, reason: "engine_moved" });
assert.deepEqual(gptLiveServeDecision({ ...base, servedEngine: "gemini" }), { live: false, reason: "engine_moved" });
for (const l of ["he", "es", "", null, undefined]) assert.deepEqual(gptLiveServeDecision({ ...base, language: l }), { live: false, reason: "language" }, String(l));
ok("serve decision: GPT-Live only when stored + own reception + OpenAI served + fr / en; each other case its reason");

const engine = { realtimeProvider: "openai", model: "gpt-realtime-2.1", voice: "marin", speed: 1, noiseReductionLevel: 8, voiceProfile: { pace: "normal" } };
const live = onGptLive(engine, { live: true });
assert.deepEqual(live, { ...engine, realtimeProvider: "openai_live" }, "only realtimeProvider changes; the OpenAI model stays (the worker's failover)");
assert.equal(onGptLive(engine, { live: false, reason: "language" }), engine, "not live → the SAME object (byte-identical payload)");
ok("onGptLive: realtimeProvider only; otherwise the same object");

assert.deepEqual(gptLiveLanguages(), ["fr", "en"], "the package's table");
assert.equal(gptLiveSpeaks("he"), false);
assert.equal(gptLiveSpeaks("fr"), true);
// Voice v2 block D (VP-approved, 16/12): the voice follows the call's language; no « two voices » any more.
assert.deepEqual(GPT_LIVE_ADMIN_LINE, {
  fr: "Expérimental : voix choisie d'après la langue de l'appel et la voix du compte, phrases parfois reformulées, pas d'hébreu.",
  en: "Experimental: the voice follows the call's language and the account's voice, sentences may be rephrased, no Hebrew.",
  he: "ניסיוני: הקול נבחר לפי שפת השיחה והקול של החשבון, משפטים עשויים להיות מנוסחים מחדש, ללא עברית.",
});
for (const l of ["fr", "en", "he"] as const) {
  assert.doesNotMatch(GPT_LIVE_ADMIN_LINE[l], /deux voix|two voices|שני קולות/, `${l}: the old « two voices » claim is gone`);
  for (const name of ["marin", "cedar", "beacon", "cinder", "stone", "vesper", "OpenAI", "GPT"]) assert.ok(!GPT_LIVE_ADMIN_LINE[l].includes(name), `${l}: no supplier / voice name (${name})`);
}
ok("languages fr / en from the package; the admin line names no supplier or voice");

// ── 2. Storage ───────────────────────────────────────────────────────────
assert.deepEqual(parseRealtimeProvider("openai_live"), { ok: true, value: "openai_live" });
assert.deepEqual(parseRealtimeProvider(" OpenAI_Live "), { ok: true, value: "openai_live" });
assert.deepEqual(parseRealtimeProvider("openai"), { ok: true, value: null }, "unchanged: openai stores NULL");
assert.deepEqual(parseRealtimeProvider("xai"), { ok: true, value: "xai" });
assert.equal(parseRealtimeProvider("openai-live").ok, false, "a near miss is refused");
assert.equal(effectiveRealtimeProvider("openai_live"), "openai", "the voice layer reads GPT-Live as OpenAI");
assert.deepEqual(adminOnlyProviderUpdate({ realtimeProvider: "openai_live" }, false), { update: {} }, "a tenant's is dropped");
assert.deepEqual(adminOnlyProviderUpdate({ realtimeProvider: "openai_live" }, true), { update: { realtimeProvider: "openai_live" } });
assert.equal(parseEngineOverride({ engine: "openai_live", model: null }), null, "never a product / sales override");
assert.ok(parseEngineOverride({ engine: "xai", model: null }), "presence: a real engine parses");
ok("storage: admin parse accepts it, tenant dropped, the voice layer reads OpenAI, overrides refuse it");

// ── 3. The write guard ───────────────────────────────────────────────────
type Row = { voice: string; model: string; speed: number; realtimeProvider: string | null; voiceProfile: unknown; noiseReductionLevel: number; voiceConfig: unknown };
const liveRow: Row = { voice: "ash", model: "gpt-realtime-2", speed: 1, realtimeProvider: "openai_live", voiceProfile: null, noiseReductionLevel: 8, voiceConfig: null };
const save = (row: Row, patch: Record<string, unknown>, isAdmin: boolean) => {
  const r = inboundVoiceConfigUpdates({ voiceConfig: patch }, row, isAdmin, voicesFor);
  assert.ok(r && "updates" in r, JSON.stringify(r));
  return { ...row, ...r.updates } as Row;
};
assert.equal(save(liveRow, { pace: "fast" }, false).realtimeProvider, "openai_live", "a tenant's voice save keeps GPT-Live");
assert.equal(save(liveRow, { voiceId: "marin" }, false).realtimeProvider, "openai_live", "a tenant's voice choice keeps GPT-Live");
assert.equal(save(liveRow, { advanced: { speakingStyle: "calme" } }, true).realtimeProvider, "openai_live", "an admin's style edit keeps GPT-Live");
assert.equal(save(liveRow, { engine: "xai" }, true).realtimeProvider, "xai", "an admin who picks Grok leaves GPT-Live");
assert.notEqual(save(liveRow, { engine: "openai" }, true).realtimeProvider, "openai_live", "an admin who picks OpenAI leaves GPT-Live");
// Presence: on an OpenAI account the same tenant save writes OpenAI's image (no GPT-Live from nowhere).
assert.notEqual(save({ ...liveRow, realtimeProvider: null }, { pace: "fast" }, false).realtimeProvider, "openai_live");
ok("write guard: tenant + admin non-engine saves keep GPT-Live; an engine pick leaves it; never set from nowhere");

// To GPT-Live and back (the admin's legacy field, as PUT /api/admin/configs runs it): every voice byte identical.
const openaiRow: Row = { ...liveRow, realtimeProvider: null, voice: "cedar", voiceProfile: { pace: "slow" }, voiceConfig: null };
const toLive = inboundLegacyVoiceUpdates(openaiRow, { realtimeProvider: "openai_live" });
const afterTo = { ...openaiRow, realtimeProvider: "openai_live", ...toLive } as Row;
const back = inboundLegacyVoiceUpdates(afterTo, { realtimeProvider: null });
const afterBack = { ...afterTo, realtimeProvider: null, ...back } as Row;
for (const k of ["voice", "speed", "voiceProfile", "noiseReductionLevel", "model"] as const) {
  assert.deepEqual(afterTo[k], openaiRow[k], `to GPT-Live: ${k} unchanged`);
  assert.deepEqual(afterBack[k], openaiRow[k], `and back: ${k} unchanged`);
}
assert.deepEqual(fromInboundColumns(afterTo as never), fromInboundColumns(openaiRow as never), "the voice read is the same voice");
assert.ok(!("voice" in toLive) && !("voiceProfile" in toLive), "no voice column written by the switch");
// Presence: a real engine switch DOES move the voice (the sensor works).
const toXai = inboundLegacyVoiceUpdates(openaiRow, { realtimeProvider: "xai" });
assert.ok("voiceProfile" in toXai, "sensor: a switch to Grok writes the voice");
ok("to GPT-Live and back: voice / speed / profile / noise / model byte-identical (presence: a Grok switch writes)");

// ── 4. The served voice + the worker's mapping ───────────────────────────
for (const [stored, heard] of [["marin", "marin"], ["cedar", "cedar"], ["ash", "cedar"], ["coral", "marin"], ["shimmer", "marin"], ["verse", "cedar"]] as const) {
  const v = fromInboundColumns({ ...liveRow, voice: stored } as never);
  assert.equal(v.voiceId, stored, "served = the stored OpenAI voice");
  assert.equal(gptLiveOptions({ voice: v.voiceId }, {}).voice, heard, `${stored} → ${heard} on GPT-Live`);
}
ok("served voice = the stored OpenAI voice; the worker hears marin / cedar kept, others by gender");

// ── 5. Hebrew ────────────────────────────────────────────────────────────
async function hebrew() {
  const before = { realtimeProvider: null, model: "gpt-realtime-2", primaryLanguage: "he", voiceProfile: null };
  const r = await engineLanguageSaveRefusal("00000000-0000-4000-8000-000000000001", before, { ...before, realtimeProvider: "openai_live" }, true);
  assert.deepEqual(r, { status: 409, body: { error: "engine_language_unsupported", language: "he", engine: "openai_live", model: "gpt-live-1.1" } });
  // An admin who changes a GPT-Live account's language to Hebrew: refused too.
  const liveFr = { ...before, realtimeProvider: "openai_live", primaryLanguage: "fr" };
  const r2 = await engineLanguageSaveRefusal("00000000-0000-4000-8000-000000000001", liveFr, { ...liveFr, primaryLanguage: "he" }, true);
  assert.equal(r2?.body.error, "engine_language_unsupported");
  ok("Hebrew: setting GPT-Live on a Hebrew account, or an admin moving a GPT-Live account to Hebrew → 409 engine_language_unsupported");
}

hebrew().then(
  () => console.log(`gpt-live: all assertions passed (${groups} groups)`),
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);

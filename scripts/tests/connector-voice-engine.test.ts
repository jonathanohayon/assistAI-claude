// A connector's chosen voice is the one spoken on every engine (pure parts).
//   1. the 18 cases: each of the 6 recommended voices × an OpenAI / Gemini /
//      Grok account → the voice stored by the connector write rules → the
//      payload → the voice the WORKER would speak (a test oracle re-written
//      from the worker's code, nothing imported from it) = the catalogue's
//      equivalentVoice(id, engine); on Gemini / Grok the oracle takes the
//      override branch, never the gender fallback; on OpenAI the voice column
//      IS the pick;
//   2. the 6 picks → 6 distinct served voices on every engine (also when the
//      pick is sent as our catalogue id of the account's engine);
//   3. the tenant gate (voiceOverrides written directly → 403), a patch
//      without a voiceId → the planned voice untouched;
//   4. the engine switch rule for connectors, the served engine ("auto" =
//      the account's; OpenAI account byte-identical; an admin-pinned engine
//      kept);
//   5. source guards: write.ts reuses resolveVoiceChoice (never a copy), the
//      gate runs on the raw patch first, the routes move connector voices in
//      the engine-switch transaction.
// Mock data only. Run with:  npx tsx scripts/tests/connector-voice-engine.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { servedConnectorVoice } from "../../lib/connectors/route";
import { connectorEngine, connectorVoiceOnAccountEngine, pinEngineVoice } from "../../lib/connectors/voice-engine";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { catalogueIdFor, equivalentVoice, recommendedVoices } from "../../lib/voice/catalogue";
import { resolveVoiceChoice, voiceAfterEngineSwitch } from "../../lib/voice/choice";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { toEngineSettings } from "../../lib/voice/engine";
import { RECOMMENDED_VOICE_IDS } from "../../lib/voice/stored-defaults";
import { planVoiceWrite } from "../../lib/voice/store";

import { workerSpeaks, type WorkerPayload } from "./fixtures/connector-voice-engine/worker-oracle";

const ROOT = new URL("../../", import.meta.url).pathname;
const src = (f: string) => readFileSync(join(ROOT, f), "utf8");
const marinPlain = (): Voice => ({ ...DEFAULT_VOICE, voiceId: "marin" });
const ENGINES: RealtimeProvider[] = ["openai", "gemini", "xai"];

// The connector write rule (lib/connectors/write.ts voiceToStore), composed
// from the same functions; the source guard in 5 pins write.ts to them.
function store(current: Voice | null, patch: Record<string, unknown>, isAdmin: boolean, account: RealtimeProvider): Voice | { refused: number } {
  const base = current ?? DEFAULT_VOICE;
  const plan = planVoiceWrite(base, patch, isAdmin);
  if (!plan.ok) return { refused: plan.status };
  if (typeof patch.voiceId !== "string" || !patch.voiceId.trim()) return plan.voice;
  const engine = connectorEngine(plan.voice, account);
  return pinEngineVoice(resolveVoiceChoice(base, plan.voice, patch, engine), engine);
}
const payloadOf = (v: Voice, account: RealtimeProvider): WorkerPayload => {
  const e = toEngineSettings(servedConnectorVoice(v, "gpt-realtime-2", account), { defaultModel: "gpt-realtime-2" });
  return { realtimeProvider: e.realtimeProvider, voice: e.voice, voiceProfile: { voiceOverrides: e.voiceProfile.voiceOverrides } };
};
const asVoice = (r: Voice | { refused: number }): Voice => {
  assert.ok(!("refused" in r), "not refused");
  return r as Voice;
};

// ── 1. The 18 cases ─────────────────────────────────────────────────────
const table: string[] = [];
for (const engine of ENGINES) {
  for (const pick of RECOMMENDED_VOICE_IDS) {
    const id = catalogueIdFor("openai", pick)!;
    const want = equivalentVoice(id, engine)!.name;
    // Created with the pick (current = none), and patched onto another pick.
    for (const [label, current] of [
      ["create", null],
      ["patch", { ...DEFAULT_VOICE, voiceId: pick === "cedar" ? "marin" : "cedar" }],
    ] as const) {
      const spoken = workerSpeaks(payloadOf(asVoice(store(current, { voiceId: pick }, false, engine)), engine));
      assert.equal(spoken.engine, engine, `${label} ${pick} on ${engine}: the call runs on the account's engine`);
      assert.equal(spoken.voice, want, `${label} ${pick} on ${engine}: the worker speaks the catalogue equivalent`);
      assert.equal(spoken.branch, engine === "openai" ? "voice-column" : "override", `${label} ${pick} on ${engine}: never the gender fallback`);
      if (label === "create") table.push(`${engine.padEnd(6)} ${pick.padEnd(7)} → ${spoken.voice} (${spoken.branch})`);
    }
  }
}
assert.equal(table.length, 18);
console.log(`ok: 1. 18 cases (6 picks × 3 engines), create + patch, override branch on Gemini / Grok:\n  ${table.join("\n  ")}`);

// ── 2. 6 distinct voices on every engine ────────────────────────────────
for (const engine of ENGINES) {
  const byName = new Set(RECOMMENDED_VOICE_IDS.map((p) => workerSpeaks(payloadOf(asVoice(store(null, { voiceId: p }, false, engine)), engine)).voice));
  assert.equal(byName.size, 6, `${engine}: 6 distinct voices (picks sent as OpenAI names)`);
  // The picker sends OUR id of the account's engine: the same 6.
  const rec = recommendedVoices(engine);
  assert.equal(rec.length, 6, `${engine}: the catalogue recommends 6 voices`);
  const byId = rec.map((v) => workerSpeaks(payloadOf(asVoice(store(null, { voiceId: v.id }, false, engine)), engine)));
  assert.deepEqual(byId.map((s) => s.voice), rec.map((v) => v.name), `${engine}: each catalogue id → its own voice`);
  assert.ok(byId.every((s) => s.branch !== "fallback"), `${engine}: catalogue ids never reach the fallback`);
  assert.equal(new Set(byId.map((s) => s.voice)).size, 6);
}
console.log("ok: 2. 6 distinct served voices on openai / gemini / xai (OpenAI names and catalogue ids)");

// ── 2b. Read-time mapping: a stored voice WITHOUT an override ───────────
// (pre-#483 rows): the served payload names the catalogue's voice.
for (const engine of ["gemini", "xai"] as RealtimeProvider[]) {
  const heard = RECOMMENDED_VOICE_IDS.map((pick) => {
    const stored = { ...DEFAULT_VOICE, voiceId: pick };
    const s = workerSpeaks(payloadOf(stored, engine));
    assert.deepEqual([s.engine, s.voice, s.branch], [engine, equivalentVoice(catalogueIdFor("openai", pick)!, engine)!.name, "override"], `stored ${pick} without override on ${engine}`);
    return s.voice;
  });
  assert.equal(new Set(heard).size, 6, `${engine}: 6 distinct at read time`);
}
const custom = { ...DEFAULT_VOICE, voiceId: "not-a-catalogue-voice" };
assert.deepEqual(servedConnectorVoice(custom, "m", "xai").advanced.voiceOverrides, {}, "a voice outside the catalogue: served as stored");
const adminSet = { ...DEFAULT_VOICE, voiceId: "marin", advanced: { ...DEFAULT_VOICE.advanced, voiceOverrides: { gemini: "Zephyr" } } };
assert.equal(servedConnectorVoice(adminSet, "m", "gemini").advanced.voiceOverrides.gemini, "Zephyr", "an existing override wins");
assert.equal(JSON.stringify(servedConnectorVoice(marinPlain(), "m", "openai")), JSON.stringify({ ...marinPlain(), advanced: { ...marinPlain().advanced, model: "m" } }), "OpenAI: nothing added");
console.log("ok: 2b. read-time mapping: 12 stored-without-override cases → the catalogue's voice, override branch; custom / existing override / OpenAI untouched");

// ── 3. Gate and byte-identity ───────────────────────────────────────────
for (const engine of ENGINES) {
  const r = store(DEFAULT_VOICE, { voiceId: "cedar", advanced: { voiceOverrides: { gemini: "Puck" } } }, false, engine);
  assert.deepEqual(r, { refused: 403 }, `${engine}: a tenant writing voiceOverrides is refused`);
  const ok = store(DEFAULT_VOICE, { advanced: { voiceOverrides: { gemini: "Puck" } } }, true, engine);
  assert.ok(!("refused" in ok), "an admin may write it");
  const stored = { ...DEFAULT_VOICE, voiceId: "ash", patience: 3 as const, advanced: { ...DEFAULT_VOICE.advanced, voiceOverrides: { xai: "rex" } } };
  const noVoice = store(stored, { patience: 2 }, false, engine);
  const plan = planVoiceWrite(stored, { patience: 2 }, false);
  assert.ok(plan.ok);
  assert.equal(JSON.stringify(noVoice), JSON.stringify(plan.voice), `${engine}: no voiceId → exactly the planned voice`);
}
console.log("ok: 3. tenant voiceOverrides → 403 on every engine; no voiceId → byte-identical to planVoiceWrite");

// ── 4. Served engine and the engine switch ──────────────────────────────
const marin = { ...DEFAULT_VOICE, voiceId: "marin" };
assert.equal(JSON.stringify(servedConnectorVoice(marin, "m")), JSON.stringify(servedConnectorVoice(marin, "m", "openai")), "default = OpenAI");
assert.equal(servedConnectorVoice(marin, "m", "openai").engine, "auto", "an OpenAI account: the served voice unchanged (auto)");
assert.equal(servedConnectorVoice(marin, "m", "gemini").engine, "gemini", "auto follows the account's engine");
const pinned = { ...marin, engine: "openai" as const };
assert.equal(connectorVoiceOnAccountEngine(pinned, "xai").engine, "openai", "an admin-pinned engine is kept");
assert.equal(connectorEngine(pinned, "xai"), "openai");
// A connector voice chosen on OpenAI, the account then switched: the voice
// follows to its equivalent (the switch helper's rule), 6 distinct each way.
for (const [from, to] of [["openai", "gemini"], ["openai", "xai"], ["gemini", "xai"], ["xai", "openai"]] as Array<[RealtimeProvider, RealtimeProvider]>) {
  const heard = RECOMMENDED_VOICE_IDS.map((p) => {
    const chosen = asVoice(store(null, { voiceId: p }, false, from));
    const s = workerSpeaks(payloadOf(voiceAfterEngineSwitch(chosen, from, to), to));
    assert.equal(s.voice, equivalentVoice(catalogueIdFor("openai", p)!, to)!.name, `${p}: ${from} → ${to}`);
    assert.notEqual(s.branch, "fallback", `${p}: ${from} → ${to} never the fallback`);
    return s.voice;
  });
  assert.equal(new Set(heard).size, 6, `${from} → ${to}: 6 distinct`);
}
console.log("ok: 4. served engine (auto = the account's, OpenAI unchanged, pinned kept); engine switch keeps the 6 picks");

// ── 5. Source guards ────────────────────────────────────────────────────
const write = src("lib/connectors/write.ts");
assert.match(write, /import \{ resolveVoiceChoice \} from "@\/lib\/voice\/choice";/, "write.ts reuses resolveVoiceChoice");
// The voice step (voiceToStore = its `store`; voiceStep also hands the chosen voice to the live check).
const fn = write.slice(write.indexOf("function voiceStep("), write.indexOf("async function urlRefusal("));
assert.ok(fn.indexOf("planVoiceWrite(") < fn.indexOf("resolveVoiceChoice("), "the gate (planVoiceWrite on the raw patch) runs first");
assert.match(fn, /pinEngineVoice\(resolveVoiceChoice\(base, plan\.voice, patch, engine\), engine\)/);
assert.ok(!/WORKER_MAP|OPENAI_TO_GEMINI|equivalentVoice/.test(write), "no copy of the mapping in write.ts");
assert.equal((write.match(/const engineOfAccount = await accountEngine\(tx, a\.userId\);/g) ?? []).length, 2, "create + PATCH read the account's engine");
assert.equal((write.match(/[=:] voiceStep\([^)]*, engineOfAccount\)/g) ?? []).length, 2, "create + PATCH pass it to the voice step");
for (const f of ["app/api/admin/configs/[userId]/route.ts", "app/api/dashboard/config/route.ts"]) {
  const s = src(f);
  const tx = s.slice(s.indexOf("db.transaction(async (tx)"));
  assert.ok(tx.indexOf(".update(agentConfigs)") < tx.indexOf("connectorVoicesAfterEngineSwitch(tx,"), `${f}: the connector move runs in the engine-switch transaction`);
}
// #765: the row is `voiceRow` = a reception draft test's row, else `tenant.config` (today's row, exactly).
assert.match(src("lib/agent/session-config/inbound.ts"), /const voiceRow = receptionDraftRow \?\? tenant\.config;/);
// (the steps run in lib/agent/inbound-served-engine.ts, shared with the prompt preview: inbound.ts hands it voiceRow + connectorVoice)
assert.match(src("lib/agent/session-config/inbound.ts"), /inboundServedVoice\(\{[^}]*voiceRow,\s+connectorVoice,/);
assert.match(src("lib/agent/inbound-served-engine.ts"), /inboundTodayVoice\(i\.voiceRow, i\.connectorVoice\)/);
assert.match(src("lib/voice/inbound-call-voice.ts"), /servedConnectorVoice\(connectorVoice, [^\n]*effectiveRealtimeProvider\(config\.realtimeProvider\)\)/);
const vc = src("lib/connectors/voice-choice.ts");
assert.match(vc, /import \{ accountVoiceChoiceWithoutRate, callVoiceForChoice, voiceChoiceOn \} from "@\/lib\/voice\/choice-load";/, "the connector choice reuses the receptionist's loader (without the receptionist's « Écouter » rate)");
assert.ok(!/samples\.find|availableSampleKeys|tenantVoiceChoice\(/.test(vc), "no copy of the sample lookup");
assert.match(src("lib/voice/choice-load.ts"), /return receptionistChoiceVoice\(currentInboundVoice\(row\.voiceConfig, row\), effectiveRealtimeProvider\(row\.realtimeProvider\), served\);/, "the receptionist's (voice, engine) goes through the same function");
assert.match(src("lib/voice/choice-load.ts"), /const \{ voice, engine \} = await receptionistServedChoice\(row\);\s+return voiceChoiceOn\(voice, engine, row\.primaryLanguage, isAdmin\);/, "the receptionist's choice is that (voice, engine)");
console.log("ok: 5. source guards (reuse, gate first, both writes, transaction, served on the account's engine)");

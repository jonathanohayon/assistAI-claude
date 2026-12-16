// A refused voice save names the failing field by a NEUTRAL id (the shared
// builder lib/api/refusal.ts + the client-safe list lib/voice/field-ids.ts),
// never message text and never a supplier-named path:
//   - each refusal kind → its neutral id; unknown → dropped / [];
//   - tenant neutralised, admin audience = today's full detail (admin vox viewer: no fields at all);
//   - the id list: no id names a supplier; every internal path maps into the list; every list id is reachable;
//   - a planted supplier word never reaches a tenant body (presence control: the plant matches SUPPLIER);
//   - success bodies unchanged.
// Run with:  npx tsx scripts/tests/voice-refusal-fields.test.ts
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";

import type { RealtimeProvider } from "../../lib/realtime-provider";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { CONNECTOR_VOICE_MAX_BODY_BYTES, saveConnectorVoice, voxConnectorVoice, type VoxConnectorVoiceDeps } from "../../lib/voice/connector-voice-save";
import { engineTagFor, NULL_VOICE_CONFIG_IF_MATCH, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";
import { neutralFieldId, ownerRefusal, REFUSAL_CODES, REFUSAL_FIELD_IDS, refusalFields } from "../../lib/api/refusal";
import { fieldIdOf, INTERNAL_VOICE_PATHS, VOICE_FIELD_IDS } from "../../lib/voice/field-ids";
import { refusalPaths } from "../../lib/voice/refusal-fields";
import { planReceptionVoiceV2Write } from "../../lib/voice/reception-v2-write";
import { planVoiceWrite } from "../../lib/voice/store";
import { applyConnectorVoiceEdit } from "../../lib/voice/voice-edit";
import { mergeVoice } from "../../lib/voice/contract";
import { PATTERN } from "../tenant-bundle-match.mjs";

const SUPPLIER = new RegExp((PATTERN as RegExp).source, "i");
const UID = "00000000-0000-4000-8000-00000000a001";
const CID = "00000000-0000-4000-8000-00000000b001";

async function main() {
  // ── 1. The id list and the builder ────────────────────────────────────
  for (const id of VOICE_FIELD_IDS) assert.doesNotMatch(id, SUPPLIER, `id ${id} names no supplier`);
  for (const id of REFUSAL_FIELD_IDS) assert.doesNotMatch(id, SUPPLIER, `wire id ${id} names no supplier`);
  for (const c of REFUSAL_CODES) assert.doesNotMatch(c, SUPPLIER, `code ${c}`);
  // Both ways: every internal path maps INTO the list; every id of the list is the image of an internal path (none unused).
  const images = new Set<string>();
  for (const p of INTERNAL_VOICE_PATHS) {
    const id = fieldIdOf(p);
    assert.ok(id && (VOICE_FIELD_IDS as readonly string[]).includes(id), `internal path ${p} maps into the list`);
    assert.equal(fieldIdOf(`voice.${p}`), id, `the voice. prefix is stripped: ${p}`);
    assert.equal(neutralFieldId(`voice.${p}: some text`), `voice.${id}`, `wire form: ${p}`);
    images.add(id!);
  }
  assert.deepEqual([...images].sort(), [...VOICE_FIELD_IDS].sort(), "no id without an internal path, none outside the list");
  assert.equal(new Set(VOICE_FIELD_IDS).size, VOICE_FIELD_IDS.length, "no duplicate id");
  // The supplier-named internal paths are neutralised.
  assert.equal(fieldIdOf("voice.advanced.openaiTurnMode: Invalid option"), "advanced.turnMode");
  assert.equal(fieldIdOf("advanced.openaiReasoning"), "advanced.reasoning");
  assert.equal(fieldIdOf("voice.advanced.grokReasoning"), "advanced.reasoning");
  assert.equal(fieldIdOf("voice.advanced.voiceOverrides.xai"), "advanced.voiceOverride");
  assert.equal(fieldIdOf("voice.keyTerms.3"), "keyTerms", "array indexes collapse");
  assert.equal(fieldIdOf("voice.PLANT_openai_key"), null, "unlisted → null");
  assert.equal(fieldIdOf("voice"), null);
  assert.deepEqual(refusalFields(["voice.model: x", "voice.zzz: y", 3, "profile: reception only"], "tenant"), ["voice.advanced.model", "profile"], "unlisted dropped");
  assert.deepEqual(refusalFields(["voice.advanced.xaiThing: raw text"], "admin"), ["voice.advanced.xaiThing: raw text"], "admin: as given");
  assert.equal(ownerRefusal("openai_error", [], "tenant").error, "invalid_voice_config", "an unlisted code → a listed one");
  assert.equal(ownerRefusal("openai_error", [], "admin").error, "openai_error", "admin: unchanged");
  assert.deepEqual(refusalPaths("stored voice: invalid"), []);
  console.log("ok: 1. id list + builder");

  // ── 2. The shared edit reports RAW paths (the handler neutralises) ───────────
  const edit = (p: unknown, viewer: "tenant" | "admin" = "tenant", opened = {}) => applyConnectorVoiceEdit(DEFAULT_VOICE, p, "openai", viewer, opened);
  const fieldsOf = async (p: unknown, viewer: "tenant" | "admin" = "tenant", opened = {}) => {
    const r = await edit(p, viewer, opened);
    assert.equal(r.ok, false, JSON.stringify(p));
    return (r as { fields: string[] }).fields;
  };
  assert.deepEqual(await fieldsOf({ voiceId: "nobody" }), ["voice.voiceId"], "unknown voice");
  assert.deepEqual(await fieldsOf({ style: { speed: 9 } }), ["voice.style.speed"], "speed stop");
  assert.deepEqual(await fieldsOf({ style: { warmth: 9 } }, "admin"), ["voice.style.warmth"], "warmth stop");
  assert.deepEqual(await fieldsOf({ style: { emotion: 9 } }, "admin"), ["voice.style.emotion"], "emotion stop");
  assert.deepEqual(await fieldsOf({ style: { warmth: 4 } }), ["voice.style.warmth"], "warmth hidden from a tenant");
  assert.deepEqual(await fieldsOf({ language: { preferred: "zz" } }), ["voice.language.preferred"], "language");
  assert.deepEqual(await fieldsOf({ patience: 1 }), ["voice.patience"], "an admin-only key as a tenant");
  assert.deepEqual(await fieldsOf({ engine: "zzz" }, "admin"), ["voice.engine"], "admin engine");
  assert.deepEqual(await fieldsOf({ model: "zzz" }, "admin"), ["voice.model"], "admin model (raw module path; the builder maps it)");
  assert.deepEqual(await fieldsOf("not an object"), [], "unknown cause → []");
  // Success unchanged.
  const good = await edit({ style: { speed: 3 } });
  assert.ok(good.ok && !("fields" in good), "success has no fields");
  console.log("ok: 2. refusal kind → path");

  // ── 3. The vox handler (fake deps): 400 bodies carry fields; 200 unchanged ──
  const state = { rows: new Map<string, unknown>(), writes: 0 };
  const accountVoice: unknown = { ...DEFAULT_VOICE, engine: "openai", advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime" } };
  const deps: VoxConnectorVoiceDeps = {
    session: async () => ({ userId: UID }),
    accountSite: async () => "vox",
    connector: async () => ({ voiceConfig: state.rows.get("c") ?? null }),
    view: async (): Promise<ConnectorVoiceView | null> => ({ profile: null, engine: "openai" as RealtimeProvider, model: "mock-model-1", ifMatch: NULL_VOICE_CONFIG_IF_MATCH, display: { controls: [], languages: [] } }),
    accountVoice: async () => accountVoice,
    opened: async () => ({}),
    consume: async () => ({ ok: true }),
    write: async (_u, _c, _e, next) => {
      state.rows.set("c", JSON.parse(JSON.stringify(next)));
      state.writes++;
      return true;
    },
    logError: async () => {},
    engineChoiceOn: () => false,
  };
  const TAG = engineTagFor("openai", "mock-model-1");
  const patch = (body: unknown, raw?: string) =>
    voxConnectorVoice(new Request("http://localhost/x", { method: "PATCH", body: raw ?? JSON.stringify(body), headers: { "content-type": "application/json" } }), "PATCH", CID, deps);
  const ok = (profile: unknown) => ({ profile, engineTag: TAG, ifMatch: NULL_VOICE_CONFIG_IF_MATCH });
  const refusal = async (r: Response, status: number, error: string) => {
    assert.equal(r.status, status);
    const b = (await r.json()) as { error: string; fields: string[] };
    assert.equal(b.error, error);
    assert.deepEqual(Object.keys(b).sort(), ["error", "fields"], "only error + fields");
    return b.fields;
  };
  assert.deepEqual(await refusal(await patch(ok({ voiceId: "nobody" })), 400, "invalid_profile"), ["voice.voiceId"]);
  assert.deepEqual(await refusal(await patch(ok({ style: { speed: 9 } })), 400, "invalid_profile"), ["voice.style.speed"]);
  assert.deepEqual(await refusal(await patch(ok({ style: { warmth: 4 } })), 400, "invalid_profile"), ["voice.style.warmth"]);
  assert.deepEqual(await refusal(await patch(ok({ style: { emotion: 4 } })), 400, "invalid_profile"), ["voice.style.emotion"]);
  assert.deepEqual(await refusal(await patch(ok({ language: { preferred: "zz" } })), 400, "invalid_profile"), ["voice.language.preferred"]);
  assert.deepEqual(await refusal(await patch(ok({ patience: 1 })), 400, "invalid_profile"), ["voice.patience"]);
  assert.deepEqual(await refusal(await patch(ok({ engine: "openai" })), 400, "invalid_body"), ["voice.engine"]);
  assert.deepEqual(await refusal(await patch(ok({ model: null })), 400, "invalid_body"), ["voice.advanced.model"]);
  assert.deepEqual(await refusal(await patch(null, "{nope"), 400, "invalid_body"), [], "structural body error: no field");
  assert.deepEqual(await refusal(await patch(ok({ voiceId: "x".repeat(CONNECTOR_VOICE_MAX_BODY_BYTES) })), 400, "invalid_body"), []);
  assert.equal(state.writes, 0, "nothing written on any refusal");
  // An admin viewer's bodies are exactly as before: { error } only (the admin twin route).
  const adminRes = await saveConnectorVoice(
    new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(ok({ voiceId: "nobody" })), headers: { "content-type": "application/json" } }),
    { userId: UID, connectorId: CID, viewer: "admin", site: "vox" },
    deps,
  );
  assert.equal(adminRes.status, 400);
  assert.deepEqual(await adminRes.json(), { error: "invalid_profile" }, "admin viewer: unchanged body, no fields");
  const saved = await patch(ok({ style: { speed: 3 } }));
  assert.equal(saved.status, 200);
  assert.ok(!("fields" in ((await saved.json()) as object)), "a success body is unchanged (no fields)");
  assert.equal(state.writes, 1);
  console.log("ok: 3. vox PATCH 400 bodies name the path; 200 unchanged");

  // ── 4. The reception planners: paths only; a planted supplier word never reaches a body ──
  const PLANT = 'voice.engine: Invalid option: expected one of "openai"|"gemini"|"xai"';
  assert.match(PLANT, SUPPLIER, "presence control: the plant matches the repo's supplier pattern");
  assert.doesNotMatch(JSON.stringify(refusalPaths(PLANT)), SUPPLIER, "the plant reduced to its path");
  // The REAL message of an invalid engine value (the module / zod text names suppliers).
  const raw = mergeVoice(DEFAULT_VOICE as Voice, { engine: "zzz" });
  assert.ok(!raw.ok);
  assert.match(raw.error, SUPPLIER, "presence control: the raw merge error names a supplier");
  const adminPlan = planVoiceWrite(DEFAULT_VOICE as Voice, { engine: "zzz" }, true);
  assert.ok(!adminPlan.ok);
  assert.deepEqual(adminPlan.fields, [raw.error], "admin: the full text, as today");
  const plan = planVoiceWrite(DEFAULT_VOICE as Voice, { engine: "zzz" }, false);
  assert.ok(!plan.ok);
  assert.equal(plan.status, 400);
  assert.equal(plan.error, "invalid_voice_config");
  assert.deepEqual(plan.fields, ["voice.engine"]);
  assert.doesNotMatch(JSON.stringify(plan), SUPPLIER, "planVoiceWrite (tenant): no supplier word in the body");
  // R2: the 403 list is neutralised too (the internal paths name suppliers).
  const gated = planVoiceWrite(DEFAULT_VOICE as Voice, { advanced: { openaiTurnMode: "semantic_vad", grokReasoning: "high", voiceOverrides: { xai: "x" } } }, false);
  assert.ok(!gated.ok && gated.status === 403);
  assert.ok(gated.fields?.includes("voice.advanced.turnMode") && gated.fields.includes("voice.advanced.voiceOverride"), `403 ids: ${JSON.stringify(gated.fields)}`);
  assert.ok(gated.fields!.every((f) => REFUSAL_FIELD_IDS.includes(f)), "403 ids are on the list");
  assert.doesNotMatch(JSON.stringify(gated), SUPPLIER, "the 403 body names no supplier");
  const rec = planReceptionVoiceV2Write({ storedVoiceConfig: null, storedColumns: {} as never, v1Patch: { engine: "zzz" }, actor: "tenant" } as never);
  assert.ok(!rec.ok);
  assert.equal(rec.status, 400);
  const recBody = rec.body as { fields: string[] };
  assert.deepEqual(recBody.fields, ["voice.engine"], `reception tenant: neutral ids: ${JSON.stringify(rec.body)}`);
  const recAdmin = planReceptionVoiceV2Write({ storedVoiceConfig: null, storedColumns: {} as never, v1Patch: { engine: "zzz" }, actor: "admin" } as never);
  assert.ok(!recAdmin.ok && (recAdmin.body as { fields: string[] }).fields[0].includes(": "), "reception admin: the full text, as today");
  assert.doesNotMatch(JSON.stringify(rec.body), SUPPLIER, "reception planner: no supplier word in the body");
  console.log("ok: 4. reception planners + planted supplier word");

  // ── 5. The screens' sentence map ⇔ the id list (the FE module lands separately) ──
  // Expected: components/bricks/voice/field-sentences.ts exporting VOICE_FIELD_SENTENCES: Record<VoiceFieldId, { fr; en; he }>.
  const sentencesFile = path.join(__dirname, "..", "..", "components", "bricks", "voice", "field-sentences.ts");
  if (existsSync(sentencesFile)) {
    const { VOICE_FIELD_SENTENCES } = (await import(sentencesFile)) as { VOICE_FIELD_SENTENCES: Record<string, Record<string, string>> };
    assert.deepEqual(Object.keys(VOICE_FIELD_SENTENCES).sort(), [...VOICE_FIELD_IDS].sort(), "no id without a sentence, no sentence without an id");
    for (const [id, s] of Object.entries(VOICE_FIELD_SENTENCES)) for (const l of ["fr", "en", "he"]) assert.ok(typeof s[l] === "string" && s[l].length > 0, `${id}.${l}`);
    console.log("ok: 5. the sentence map matches the id list");
  } else console.log("skip: 5. components/bricks/voice/field-sentences.ts not present (the FE map lands with the FE PR)");

  console.log("ALL VOICE-REFUSAL-FIELDS TESTS PASSED");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

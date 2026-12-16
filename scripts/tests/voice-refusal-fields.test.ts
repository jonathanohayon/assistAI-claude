// A refused voice save names the failing field as a schema PATH only, never
// the message text (vox PATCH + /save voice part, reception PUT planners).
//   - each refusal kind → its path; unknown → [];
//   - a planted supplier word never reaches a body (presence control: the plant matches the repo's SUPPLIER);
//   - success bodies unchanged.
// Run with:  npx tsx scripts/tests/voice-refusal-fields.test.ts
import assert from "node:assert/strict";

import type { RealtimeProvider } from "../../lib/realtime-provider";
import { DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import { CONNECTOR_VOICE_MAX_BODY_BYTES, voxConnectorVoice, type VoxConnectorVoiceDeps } from "../../lib/voice/connector-voice-save";
import { engineTagFor, NULL_VOICE_CONFIG_IF_MATCH, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";
import { draftFieldPaths, refusalPaths } from "../../lib/voice/refusal-fields";
import { planReceptionVoiceV2Write } from "../../lib/voice/reception-v2-write";
import { planVoiceWrite } from "../../lib/voice/store";
import { applyConnectorVoiceEdit } from "../../lib/voice/voice-edit";
import { mergeVoice } from "../../lib/voice/contract";
import { PATTERN } from "../tenant-bundle-match.mjs";

const SUPPLIER = new RegExp((PATTERN as RegExp).source, "i");
const UID = "00000000-0000-4000-8000-00000000a001";
const CID = "00000000-0000-4000-8000-00000000b001";

async function main() {
  // ── 1. The helper ─────────────────────────────────────────────────────
  assert.deepEqual(refusalPaths("voice.voiceId: not a voice of the table"), ["voice.voiceId"]);
  assert.deepEqual(refusalPaths("voice.model: not a model offered for this engine"), ["voice.advanced.model"]);
  assert.deepEqual(refusalPaths("stored voice: invalid"), [], "not a path → dropped");
  assert.deepEqual(refusalPaths(undefined), []);
  assert.deepEqual(draftFieldPaths(["voice.a: x", "voice.a: y", 3]), ["voice.a"], "deduped, non-strings dropped");
  console.log("ok: 1. helper");

  // ── 2. The shared tenant edit: each refusal kind → its path ───────────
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
  assert.deepEqual(await fieldsOf({ model: "zzz" }, "admin"), ["voice.advanced.model"], "admin model");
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
  const plan = planVoiceWrite(DEFAULT_VOICE as Voice, { engine: "zzz" }, true);
  assert.ok(!plan.ok);
  assert.equal(plan.status, 400);
  assert.equal(plan.error, "invalid_voice_config");
  assert.deepEqual(plan.fields, ["voice.engine"]);
  assert.doesNotMatch(JSON.stringify(plan), SUPPLIER, "planVoiceWrite: no supplier word in the body");
  assert.deepEqual((planVoiceWrite(DEFAULT_VOICE as Voice, { engine: "openai" }, false) as { fields?: string[] }).fields, ["engine"], "403 admin_only fields kept");
  const rec = planReceptionVoiceV2Write({ storedVoiceConfig: null, storedColumns: {} as never, v1Patch: { engine: "zzz" }, actor: "admin" } as never);
  assert.ok(!rec.ok);
  assert.equal(rec.status, 400);
  const recBody = rec.body as { fields: string[] };
  assert.deepEqual(recBody.fields.every((f: string) => /^voice(\.[A-Za-z]+)*$/.test(f)), true, `reception fields are paths: ${JSON.stringify(rec.body)}`);
  assert.doesNotMatch(JSON.stringify(rec.body), SUPPLIER, "reception planner: no supplier word in the body");
  console.log("ok: 4. reception planners + planted supplier word");

  console.log("ALL VOICE-REFUSAL-FIELDS TESTS PASSED");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

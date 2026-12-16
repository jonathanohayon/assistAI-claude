// THE guard for validator text on the wire (VP 16/12, sweep R1-R5): a refused
// voice save must carry NO supplier word in any `error` / `fields` VALUE or KEY
// for a tenant, whatever the validator prints and whatever the input.
//
// Scope (honest): it drives the REAL planners and handlers every tenant voice
// write goes through, not each route's HTTP shell (those delegate to these, which
// the static callers pin below): planVoiceWrite (connectors POST/PATCH, outbound
// agents POST/PATCH, vox /save agent part), inbound / outbound voiceConfig updates
// (PUT /api/dashboard/config, outbound agents), the vox voice PATCH handler (and
// /save's voice part: same function), the live-test draft refusal.
//
// Two plants, both through the real code:
//   1. VALIDATOR plant: zod 4's global customError returns a supplier-named
//      message for EVERY zod issue (so any validator text that reaches a body is caught);
//   2. INPUT plant: every field of the voice schema gets invalid values, plus an
//      unknown key « PLANT_openai_key » (top level, advanced, voiceOverrides).
// Assertions: no word of scripts/wire-words.mjs nor « PLANT » in the body bytes;
// `error` in the listed codes; `fields` ⊆ the neutral id list. A PRESENCE CONTROL
// runs the old leaking planner (a copy below) through the same sensor: it must leak.
// Admin audience: bodies keep the full detail (asserted separately).
//
// Run with:  npx tsx scripts/tests/validator-text-wire.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

import { GATED } from "../../lib/api/write-route-table";
import { REFUSAL_CODES, REFUSAL_FIELD_IDS } from "../../lib/api/refusal";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { DEFAULT_VOICE, mergeVoice, type Voice } from "../../lib/voice/contract";
import { saveConnectorVoice, voxConnectorVoice, type VoxConnectorVoiceDeps } from "../../lib/voice/connector-voice-save";
import { engineTagFor, NULL_VOICE_CONFIG_IF_MATCH, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";
import { planReceptionVoiceV2Write } from "../../lib/voice/reception-v2-write";
import { inboundVoiceConfigUpdates, outboundVoiceConfigUpdates } from "../../lib/voice/route-writes";
import { planVoiceWrite, VOICE_ADMIN_ONLY_PATHS } from "../../lib/voice/store";
import { draftRefusal } from "../../lib/live-test/policy";
import { voicesFor } from "../../lib/realtime";
import { wireWords } from "../wire-words.mjs";
import { PATTERN } from "../tenant-bundle-match.mjs";

const SUPPLIER = new RegExp((PATTERN as RegExp).source, "i");
const ROOT = path.resolve(__dirname, "..", "..");
const UID = "00000000-0000-4000-8000-00000000a001";
const CID = "00000000-0000-4000-8000-00000000b001";
const PLANT_MESSAGE = "PLANT_xai_gemini_gpt-realtime-2.1";

/** The tenant routes whose voice refusal is built by the surfaces below (cross-checked with GATED). */
const VALIDATOR_ROUTES: { route: string; method: "POST" | "PUT" | "PATCH"; surface: string }[] = [
  { route: "/api/dashboard/connectors", method: "POST", surface: "planVoiceWrite" },
  { route: "/api/dashboard/connectors/[id]", method: "PATCH", surface: "planVoiceWrite" },
  { route: "/api/vox/connectors/[id]/save", method: "PATCH", surface: "planVoiceWrite + voxVoice" },
  { route: "/api/vox/connectors/[id]/voice", method: "PATCH", surface: "voxVoice" },
  { route: "/api/dashboard/outbound-agents", method: "POST", surface: "outbound" },
  { route: "/api/dashboard/outbound-agents/[id]", method: "PATCH", surface: "outbound" },
  { route: "/api/dashboard/config", method: "PUT", surface: "inbound" },
  { route: "/api/live-test/token", method: "POST", surface: "draft" },
  { route: "/api/livekit/web-token", method: "POST", surface: "draft" },
];

type Captured = { status: number; body: unknown };
const COLUMNS = { voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: 8 };
const OUT_ROW = { voice: "echo", personality: { vitesse: 7, creativite: 2 }, noiseReductionLevel: 5, voiceConfig: null };

// ── The inputs: every field × invalid values, + the unknown keys ─────────
const BAD_VALUES: unknown[] = ["zzz", 123456, null, {}, [], true, "PLANT_openai_key"];
function patches(): unknown[] {
  const out: unknown[] = [];
  const top = Object.keys(DEFAULT_VOICE).filter((k) => k !== "version");
  for (const k of top) for (const v of BAD_VALUES) out.push({ [k]: v });
  for (const k of Object.keys(DEFAULT_VOICE.advanced)) for (const v of BAD_VALUES) out.push({ advanced: { [k]: v } });
  for (const e of ["openai", "gemini", "xai", "PLANT_openai_key"]) for (const v of BAD_VALUES) out.push({ advanced: { voiceOverrides: { [e]: v } } });
  for (const k of ["speed", "warmth", "emotion", "PLANT_openai_key"]) for (const v of BAD_VALUES) out.push({ style: { [k]: v } });
  for (const k of ["preferred", "adapt", "PLANT_openai_key"]) for (const v of BAD_VALUES) out.push({ language: { [k]: v } });
  out.push({ PLANT_openai_key: 1 }, { advanced: { PLANT_openai_key: 1 } }, { advanced: { voiceOverrides: { PLANT_openai_key: "x" } } });
  // Valid values of admin-only keys (the 403 list): a tenant CHANGES a gated value.
  out.push({ engine: "xai" }, { advanced: { model: "m" } }, { advanced: { openaiTurnMode: "semantic_vad" } }, { advanced: { grokReasoning: "none" } }, { advanced: { voiceOverrides: { xai: "x" } } });
  return out;
}

// ── The surfaces ─────────────────────────────────────────────────────────
const asCaptured = (status: number, body: unknown): Captured => ({ status, body });
const surfaces: Record<string, (patch: unknown) => Promise<Captured | null>> = {
  planVoiceWrite: async (p) => {
    const r = planVoiceWrite(DEFAULT_VOICE as Voice, p, false);
    return r.ok ? null : asCaptured(r.status, { error: r.error, fields: r.fields });
  },
  inbound: async (p) => {
    const r = inboundVoiceConfigUpdates({ voiceConfig: p }, { ...COLUMNS, voiceConfig: null } as never, false, voicesFor);
    return r && "error" in r ? asCaptured(r.error.status, r.error.body) : null;
  },
  outbound: async (p) => {
    const r = outboundVoiceConfigUpdates({ voiceConfig: p }, OUT_ROW as never, false);
    return r && "error" in r ? asCaptured(r.error.status, r.error.body) : null;
  },
  draft: async (p) => {
    const r = planReceptionVoiceV2Write({ storedVoiceConfig: null, storedColumns: COLUMNS as never, v1Patch: p, actor: "tenant" });
    return r.ok ? null : asCaptured(r.status, draftRefusal(r.body));
  },
};

// vox handler with fake deps (the profile = the patch).
const state = { rows: new Map<string, unknown>(), writes: 0 };
const accountVoice: unknown = { ...DEFAULT_VOICE, engine: "openai", advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime" } };
const deps: VoxConnectorVoiceDeps = {
  session: async () => ({ userId: UID }),
  accountSite: async () => "vox",
  connector: async () => ({ voiceConfig: null }),
  view: async (): Promise<ConnectorVoiceView | null> => ({ profile: null, engine: "openai" as RealtimeProvider, model: "mock-model-1", ifMatch: NULL_VOICE_CONFIG_IF_MATCH, display: { controls: [], languages: [] } }),
  accountVoice: async () => accountVoice,
  opened: async () => ({}),
  consume: async () => ({ ok: true }),
  write: async () => {
    state.writes++;
    return true;
  },
  logError: async () => {},
  engineChoiceOn: () => false,
};
const voxBody = (profile: unknown) => JSON.stringify({ profile, engineTag: engineTagFor("openai", "mock-model-1"), ifMatch: NULL_VOICE_CONFIG_IF_MATCH });
const voxReq = (profile: unknown) => new Request("http://localhost/x", { method: "PATCH", body: voxBody(profile), headers: { "content-type": "application/json" } });
surfaces.voxVoice = async (p) => {
  const res = await voxConnectorVoice(voxReq(p), "PATCH", CID, deps);
  return res.status === 400 ? asCaptured(res.status, await res.json()) : null;
};
surfaces["planVoiceWrite + voxVoice"] = async (p) => (await surfaces.planVoiceWrite(p)) ?? (await surfaces.voxVoice(p));

// ── The sensor ───────────────────────────────────────────────────────────
function leaks(c: Captured): string[] {
  const bytes = JSON.stringify(c.body);
  const found = [...wireWords(bytes)];
  if (SUPPLIER.test(bytes)) found.push("SUPPLIER");
  if (/PLANT/i.test(bytes)) found.push("PLANT");
  return found;
}
function checkShape(c: Captured, label: string) {
  const b = c.body as { error?: unknown; fields?: unknown };
  assert.ok((REFUSAL_CODES as readonly unknown[]).includes(b.error) || b.error === "voice_v2_stored", `${label}: error ${String(b.error)} is a listed code`);
  assert.ok(Array.isArray(b.fields), `${label}: fields is an array`);
  for (const f of b.fields as unknown[]) assert.ok(REFUSAL_FIELD_IDS.includes(f as string), `${label}: field ${String(f)} is on the allow-list`);
}

// The OLD leaking planner (a copy of main's planVoiceWrite refusals), the presence control.
function leakyPlan(current: Voice, patch: unknown): Captured | null {
  const merged = mergeVoice(current, patch);
  if (!merged.ok) return asCaptured(400, { error: "invalid_voice_config", fields: [merged.error] });
  const changed = VOICE_ADMIN_ONLY_PATHS.filter((p) => JSON.stringify(p.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], current)) !== JSON.stringify(p.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], merged.value)));
  return changed.length ? asCaptured(403, { error: "admin_only", fields: changed }) : null;
}

async function sweep(label: string, run: (p: unknown) => Promise<Captured | null>, assertClean: boolean): Promise<{ refused: number; leaked: number }> {
  let refused = 0;
  let leaked = 0;
  for (const p of patches()) {
    const c = await run(p);
    if (!c) continue;
    refused++;
    const l = leaks(c);
    if (l.length) {
      leaked++;
      if (assertClean) assert.fail(`${label}: ${JSON.stringify(p)} → ${JSON.stringify(c.body)} leaks ${l.join(",")}`);
    } else if (assertClean) checkShape(c, `${label} ${JSON.stringify(p)}`);
  }
  return { refused, leaked };
}

async function main() {
  // ── 0. Presence control FIRST: the sensor + the old planner leak ──────
  assert.ok(leaks(asCaptured(400, { error: "x", fields: ['voice.engine: Invalid option: expected one of "auto"|"openai"|"gemini"|"xai"'] })).length > 0, "sensor sees a supplier list");
  assert.ok(leaks(asCaptured(403, { error: "admin_only", fields: ["advanced.openaiTurnMode"] })).length > 0, "sensor sees a supplier-named path");
  const old = await sweep("old planner", async (p) => leakyPlan(DEFAULT_VOICE as Voice, p), false);
  assert.ok(old.refused > 50 && old.leaked > 20, `presence: the old planner leaks through the same harness (${old.leaked}/${old.refused})`);
  console.log(`ok: 0. presence control: the old planner leaks ${old.leaked} of ${old.refused} refusals`);

  // ── 1. The input plant, every surface ──────────────────────────────────
  const counts: Record<string, number> = {};
  for (const [name, run] of Object.entries(surfaces)) {
    const r = await sweep(name, run, true);
    assert.ok(r.refused > 50, `${name}: the sweep reached refusals (${r.refused})`);
    counts[name] = r.refused;
  }
  // The conflict refusal names the LEGACY field names the caller sent next to voiceConfig.
  for (const [name, run] of [["inbound", (b: Record<string, unknown>) => inboundVoiceConfigUpdates(b, { ...COLUMNS, voiceConfig: null } as never, false, voicesFor)], ["outbound", (b: Record<string, unknown>) => outboundVoiceConfigUpdates(b, OUT_ROW as never, false)]] as const) {
    for (const legacy of ["voice", "speed", "temperature", "model", "realtimeProvider", "voiceProfile", "noiseReductionLevel", "personality"]) {
      const r = run({ voiceConfig: {}, [legacy]: 1 });
      if (r && "error" in r && r.error.body.error === "voice_config_conflict") assert.deepEqual(leaks({ status: 400, body: r.error.body }), [], `${name} conflict on ${legacy}`);
    }
  }
  console.log(`ok: 1. input plant, no leak: ${JSON.stringify(counts)}`);

  // ── 2. The validator plant: zod's global error map returns a supplier text ──
  const probe = mergeVoice(DEFAULT_VOICE as Voice, { engine: "zzz" });
  assert.ok(!probe.ok && !probe.error.includes("PLANT"), "no plant yet");
  z.config({ customError: () => PLANT_MESSAGE });
  try {
    const raw = mergeVoice(DEFAULT_VOICE as Voice, { engine: "zzz" });
    assert.ok(!raw.ok && raw.error.includes("PLANT_xai"), "presence: the plant reaches the raw merge error");
    assert.match(PLANT_MESSAGE, SUPPLIER, "presence: the plant matches the repo's supplier pattern");
    const leakyBody = leakyPlan(DEFAULT_VOICE as Voice, { engine: "zzz" })!;
    assert.ok(leaks(leakyBody).length > 0, "presence: the old planner leaks the plant");
    for (const [name, run] of Object.entries(surfaces)) {
      let seen = 0;
      for (const p of patches()) {
        const c = await run(p);
        if (!c) continue;
        seen++;
        assert.deepEqual(leaks(c), [], `${name} (validator plant): ${JSON.stringify(p)} → ${JSON.stringify(c.body)}`);
        checkShape(c, `${name} plant`);
      }
      assert.ok(seen > 50, `${name}: refusals under the plant (${seen})`);
    }
  } finally {
    z.config({ customError: undefined } as never);
  }
  console.log("ok: 2. validator plant (zod customError): no leak on any surface");

  // ── 3. Admin audience: full detail, as today ──────────────────────────
  const adminPlan = planVoiceWrite(DEFAULT_VOICE as Voice, { engine: "zzz" }, true);
  assert.ok(!adminPlan.ok && adminPlan.fields?.[0].includes("openai"), "admin keeps the full text");
  const adminRec = inboundVoiceConfigUpdates({ voiceConfig: { engine: "zzz" } }, { ...COLUMNS, voiceConfig: null } as never, true, voicesFor);
  assert.ok(adminRec && "error" in adminRec && JSON.stringify(adminRec.error.body).includes("openai"), "admin reception: full text");
  const adminVox = await saveConnectorVoice(voxReq({ voiceId: "nobody" }), { userId: UID, connectorId: CID, viewer: "admin", site: "vox" }, deps);
  assert.deepEqual(await adminVox.json(), { error: "invalid_profile" }, "admin vox viewer: body unchanged");
  console.log("ok: 3. admin audience unchanged");

  // ── 4. Coverage: the table ⊆ GATED; the code that builds these refusals is pinned ──
  for (const r of VALIDATOR_ROUTES) {
    const g = GATED.find((x) => x.path === r.route);
    assert.ok(g && g.methods.includes(r.method), `${r.method} ${r.route} is a GATED route`);
    assert.ok(r.surface.split(" + ").every((s) => s in surfaces), `${r.route}: surface exists`);
  }
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") ? [p] : [];
    });
  const rel = (f: string) => path.relative(ROOT, f);
  const CALLERS = /planVoiceWrite|planReceptionVoiceV2Write|inboundVoiceConfigUpdates|outboundVoiceConfigUpdates|prepareConnectorVoiceSave|saveConnectorVoice|voxConnectorVoice|draftRefusal/;
  const routeFiles = walk(path.join(ROOT, "app", "api")).filter((f) => !f.includes(`${path.sep}admin${path.sep}`) && CALLERS.test(readFileSync(f, "utf8")));
  const urlOf = (f: string) => "/" + path.dirname(rel(f)).split(path.sep).join("/");
  for (const f of routeFiles) {
    const url = urlOf(f).replace(/^\/app/, "").replace(/\/\[locale\]/, "");
    assert.ok(VALIDATOR_ROUTES.some((r) => r.route === url), `route ${url} calls a voice refusal builder and is not in VALIDATOR_ROUTES`);
  }
  const libCallers = walk(path.join(ROOT, "lib")).filter((f) => /planVoiceWrite\(|planReceptionVoiceV2Write(With)?\(/.test(readFileSync(f, "utf8"))).map(rel).sort();
  assert.deepEqual(
    libCallers,
    ["lib/connectors/write.ts", "lib/live-test/reception-draft.ts", "lib/voice/reception-v2-write.ts", "lib/voice/route-writes.ts", "lib/voice/store.ts", "lib/voice/voice-edit.ts"].sort(),
    "a NEW lib caller of the voice planners must be added here (and probed above)",
  );
  console.log(`ok: 4. coverage: ${VALIDATOR_ROUTES.length} routes in GATED, ${routeFiles.length} route files pinned, lib callers pinned`);

  // ── 5. Static taint: a validator result's text flowing into a response body ──
  // Raw `fields: [x.error]` (validator text) is only allowed where a builder / audience guards it,
  // or where the text is zod prose with no supplier vocabulary (waivers with a reason).
  const TAINT = /fields:\s*\[\s*[A-Za-z_.]+\.error\s*\]/;
  const WAIVERS: Record<string, string> = {
    "lib/voice/store.ts": "admin branch only: `isAdmin ? [merged.error] : refusalFields(...)`",
    "lib/persona/store.ts": "R8: persona schema prose, no supplier vocabulary (languages fr/he/en, greeting modes)",
    "lib/knowledge/store.ts": "R9: company-sheet prose; the client parses it by text (knowledge-ui.ts)",
  };
  const tainted = [...walk(path.join(ROOT, "lib")), ...walk(path.join(ROOT, "app", "api"))].filter((f) => TAINT.test(readFileSync(f, "utf8"))).map(rel).sort();
  for (const f of tainted) assert.ok(f in WAIVERS, `${f}: validator text in a response body without a builder: use lib/api/refusal.ts or add a waiver with a reason`);
  assert.ok(TAINT.test("fields: [merged.error]"), "presence: the taint scan sees the old shape");
  const store = readFileSync(path.join(ROOT, "lib/voice/store.ts"), "utf8");
  assert.match(store, /isAdmin \? \[merged\.error\] : refusalFields/, "the store's raw text is behind the audience");
  console.log(`ok: 5. static taint: ${tainted.length} waived file(s), none unguarded`);

  console.log("ALL VALIDATOR-TEXT-WIRE TESTS PASSED");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

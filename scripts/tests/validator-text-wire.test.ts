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
// The PERSONA (sweep R8) and COMPANY-SHEET (R9) saves go through the same
// builder (lib/api/refusal.ts personaWireId / sheetWireId): the same two plants
// and the same sensor drive their real planners (inbound / outbound persona
// updates, the outbound-agent PATCH plan, the capped sheet write), with their
// own presence control (a local copy of the old `fields:[x.error]` shape).
//
// Run with:  npx tsx scripts/tests/validator-text-wire.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

import { GATED } from "../../lib/api/write-route-table";
import { COMPANY_SHEET_REFUSAL_FIELD_IDS, PERSONA_REFUSAL_FIELD_IDS, REFUSAL_CODES, REFUSAL_FIELD_IDS } from "../../lib/api/refusal";
import { EMPTY_COMPANY_SHEET, parseCompanySheet, WEEK_DAYS, type CompanySheet } from "../../lib/knowledge/contract";
import { planCappedSheetWrite } from "../../lib/locations-cap";
import { planOutboundAgentPatch } from "../../lib/outbound-agents/patch";
import { DEFAULT_PERSONA, mergePersona } from "../../lib/persona/contract";
import { inboundPersonaUpdates, LEGACY_INBOUND_PERSONA_FIELDS, LEGACY_OUTBOUND_PERSONA_FIELDS, outboundPersonaUpdates } from "../../lib/persona/store";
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

// ── Persona (R8) and company sheet (R9): inputs, surfaces, the old shape ──
const PLANT_KEY = "PLANT_openai_key";
function personaPatches(): unknown[] {
  const out: unknown[] = [];
  for (const k of Object.keys(DEFAULT_PERSONA)) for (const v of BAD_VALUES) out.push({ [k]: v });
  for (const k of ["mode", "text", PLANT_KEY]) for (const v of BAD_VALUES) out.push({ greeting: { [k]: v } });
  for (const k of ["enabled", "text", PLANT_KEY]) for (const v of BAD_VALUES) out.push({ aiDisclosure: { [k]: v } });
  for (const v of BAD_VALUES) out.push({ languages: [v] }, { primaryLanguage: "he", languages: ["he", v] });
  out.push({ [PLANT_KEY]: 1 }, { greeting: { [PLANT_KEY]: 1 } }, { aiDisclosure: { [PLANT_KEY]: 1 } }, { aiDisclosure: { text: "PLANT_openai_key says hi" } }, { name: "x".repeat(81) + PLANT_KEY });
  return out;
}
const HOURS = Object.fromEntries(WEEK_DAYS.map((d) => [d, { open: true, openTime: "09:00", closeTime: "18:00" }]));
const LOC = { id: "loc-a", name: "Mock centre", address: "1 Mock street", hours: HOURS };
const SVC = { id: "svc-a", name: "Mock service", durationMinutes: 30, priceILS: 100, locationIds: "all", description: "" };
const SHEET0: CompanySheet = { ...EMPTY_COMPANY_SHEET, locations: [LOC] as CompanySheet["locations"], services: [SVC] as CompanySheet["services"] };
function sheetPatches(): unknown[] {
  const out: unknown[] = [null, "zzz", 7];
  for (const k of Object.keys(EMPTY_COMPANY_SHEET)) for (const v of BAD_VALUES) out.push({ [k]: v });
  for (const k of ["name", "tagline", "email", PLANT_KEY]) for (const v of BAD_VALUES) out.push({ identity: { [k]: v } });
  for (const k of [...Object.keys(LOC), PLANT_KEY]) for (const v of BAD_VALUES) out.push({ locations: [{ ...LOC, [k]: v }] });
  for (const d of [...WEEK_DAYS, PLANT_KEY]) for (const v of BAD_VALUES) out.push({ locations: [{ ...LOC, hours: { ...HOURS, [d]: v } }] });
  for (const k of ["open", "openTime", "closeTime", PLANT_KEY]) for (const v of BAD_VALUES) out.push({ locations: [{ ...LOC, hours: { ...HOURS, mon: { ...HOURS.mon, [k]: v } } }] });
  for (const k of [...Object.keys(SVC), PLANT_KEY]) for (const v of BAD_VALUES) out.push({ services: [{ ...SVC, [k]: v }] });
  for (const k of ["q", "a", PLANT_KEY]) for (const v of BAD_VALUES) out.push({ faq: [{ q: "Mock?", a: "Yes.", [k]: v }] });
  for (const k of ["url", "learnedAt", PLANT_KEY]) for (const v of BAD_VALUES) out.push({ sources: [{ url: "https://example.com", learnedAt: null, [k]: v }] });
  // The sanitizer checks reflect caller values: a planted id must not reach a tenant.
  out.push(
    { [PLANT_KEY]: 1 },
    { locations: [{ ...LOC, id: PLANT_KEY }, { ...LOC, id: PLANT_KEY }] },
    { services: [{ ...SVC, id: PLANT_KEY }, { ...SVC, id: PLANT_KEY }] },
    { services: [{ ...SVC, locationIds: [PLANT_KEY] }] },
    { identity: { email: PLANT_KEY } },
    { notes: PLANT_KEY.repeat(400) },
  );
  return out;
}
const IN_PERSONA_ROW = { agentName: "Mock", primaryLanguage: "fr", greetingInstructions: "", aiDisclosureEnabled: true, aiDisclosureText: "", personaConfig: null } as never;
const OUT_PERSONA_ROW = { agentName: "Mock", language: "fr", greeting: "", personaConfig: null } as never;
const OUT_AGENT_ROW = { ...OUT_ROW, id: "00000000-0000-4000-8000-00000000c001", userId: UID, agentName: "Mock", name: "Mock", language: "fr", greeting: "", personaConfig: null, mission: null } as never;
const SHEET_ROW = { companySheet: SHEET0, business: {}, plan: "pro" };
const personaSurfaces: Record<string, (patch: unknown) => Promise<Captured | null>> = {
  personaInbound: async (p) => {
    const r = inboundPersonaUpdates({ personaConfig: p }, IN_PERSONA_ROW, false);
    return r && "error" in r ? asCaptured(r.error.status, r.error.body) : null;
  },
  personaOutbound: async (p) => {
    const r = outboundPersonaUpdates({ personaConfig: p }, OUT_PERSONA_ROW, false);
    return r && "error" in r ? asCaptured(r.error.status, r.error.body) : null;
  },
  outboundAgentPatch: async (p) => {
    const r = planOutboundAgentPatch({ personaConfig: p }, OUT_AGENT_ROW, false);
    return "error" in r ? asCaptured(r.error.status, r.error.body) : null;
  },
};
const sheetSurfaces: Record<string, (patch: unknown) => Promise<Captured | null>> = {
  companySheet: async (p) => {
    const r = planCappedSheetWrite(SHEET_ROW, p, "tenant");
    if (r.ok) return null;
    return "body" in r ? asCaptured(r.status, r.body) : asCaptured(r.status, { error: r.error, fields: r.fields });
  },
};
/** The OLD persona / sheet refusals (copies of main's `fields:[x.error]`), the presence controls. */
async function leakyPersona(p: unknown): Promise<Captured | null> {
  const m = mergePersona(DEFAULT_PERSONA, p);
  return m.ok ? null : asCaptured(400, { error: "invalid_persona_config", fields: [m.error] });
}
async function leakySheet(p: unknown): Promise<Captured | null> {
  if (!p || typeof p !== "object") return asCaptured(400, { error: "invalid_company_sheet", fields: ["companySheet: invalid"] });
  const patch = p as Record<string, unknown>;
  const identity = patch.identity && typeof patch.identity === "object" ? patch.identity : {};
  const r = parseCompanySheet({ ...SHEET0, ...patch, version: SHEET0.version, identity: { ...SHEET0.identity, ...identity } });
  return r.ok ? null : asCaptured(400, { error: "invalid_company_sheet", fields: [r.error] });
}

// ── The sensor ───────────────────────────────────────────────────────────
function leaks(c: Captured): string[] {
  const bytes = JSON.stringify(c.body);
  const found = [...wireWords(bytes)];
  if (SUPPLIER.test(bytes)) found.push("SUPPLIER");
  if (/PLANT/i.test(bytes)) found.push("PLANT");
  return found;
}
/** Per refusal code, the `fields` a tenant body may carry (null = the code carries no `fields`). */
type Shape = Record<string, readonly string[] | null>;
const VOICE_SHAPE: Shape = Object.fromEntries([...REFUSAL_CODES, "voice_v2_stored"].map((c) => [c, REFUSAL_FIELD_IDS]));
const PERSONA_SHAPE: Shape = {
  invalid_persona_config: PERSONA_REFUSAL_FIELD_IDS,
  // fixed literals (the P4 / P5 gates), not validator text:
  admin_only: ["languages", "aiDisclosure.enabled"],
  persona_config_conflict: [...new Set([...LEGACY_INBOUND_PERSONA_FIELDS, ...LEGACY_OUTBOUND_PERSONA_FIELDS])],
};
const SHEET_SHAPE: Shape = { invalid_company_sheet: COMPANY_SHEET_REFUSAL_FIELD_IDS, location_cap: null };
function checkShape(c: Captured, label: string, shape: Shape = VOICE_SHAPE) {
  const b = c.body as { error?: unknown; fields?: unknown };
  assert.ok(typeof b.error === "string" && b.error in shape, `${label}: error ${String(b.error)} is a listed code`);
  const allowed = shape[b.error as string];
  if (allowed === null) return assert.equal(b.fields, undefined, `${label}: no fields`);
  assert.ok(Array.isArray(b.fields), `${label}: fields is an array`);
  for (const f of b.fields as unknown[]) assert.ok(allowed.includes(f as string), `${label}: field ${String(f)} is on the allow-list`);
}

// The OLD leaking planner (a copy of main's planVoiceWrite refusals), the presence control.
function leakyPlan(current: Voice, patch: unknown): Captured | null {
  const merged = mergeVoice(current, patch);
  if (!merged.ok) return asCaptured(400, { error: "invalid_voice_config", fields: [merged.error] });
  const changed = VOICE_ADMIN_ONLY_PATHS.filter((p) => JSON.stringify(p.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], current)) !== JSON.stringify(p.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], merged.value)));
  return changed.length ? asCaptured(403, { error: "admin_only", fields: changed }) : null;
}

async function sweep(label: string, run: (p: unknown) => Promise<Captured | null>, assertClean: boolean, list: unknown[] = patches(), shape: Shape = VOICE_SHAPE): Promise<{ refused: number; leaked: number }> {
  let refused = 0;
  let leaked = 0;
  for (const p of list) {
    const c = await run(p);
    if (!c) continue;
    refused++;
    const l = leaks(c);
    if (l.length) {
      leaked++;
      if (assertClean) assert.fail(`${label}: ${JSON.stringify(p)} → ${JSON.stringify(c.body)} leaks ${l.join(",")}`);
    } else if (assertClean) checkShape(c, `${label} ${JSON.stringify(p)}`, shape);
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

  // ── 1b. Persona + company sheet: presence control, then the input plant ──
  const contract: [string, Record<string, (p: unknown) => Promise<Captured | null>>, () => unknown[], Shape, (p: unknown) => Promise<Captured | null>, number][] = [
    ["persona", personaSurfaces, personaPatches, PERSONA_SHAPE, leakyPersona, 30],
    ["companySheet", sheetSurfaces, sheetPatches, SHEET_SHAPE, leakySheet, 100],
  ];
  for (const [domain, surf, list, shape, leaky, min] of contract) {
    const oldRun = await sweep(`old ${domain}`, leaky, false, list(), shape);
    assert.ok(oldRun.refused >= min && oldRun.leaked >= 3, `presence: the old ${domain} shape leaks through the same harness (${oldRun.leaked}/${oldRun.refused})`);
    for (const [name, run] of Object.entries(surf)) {
      const r = await sweep(name, run, true, list(), shape);
      assert.ok(r.refused >= min, `${name}: the sweep reached refusals (${r.refused})`);
      counts[name] = r.refused;
    }
    console.log(`ok: 1b. ${domain}: the old shape leaks ${oldRun.leaked}/${oldRun.refused}; no leak on ${Object.keys(surf).join(", ")}`);
  }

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
    // Persona + sheet under the plant: the raw text carries it, the old shape leaks it, the planners don't.
    assert.ok(leaks((await leakyPersona({ name: 1 }))!).includes("PLANT"), "presence: the old persona shape leaks the plant");
    assert.ok(leaks((await leakySheet({ notes: 1 }))!).includes("PLANT"), "presence: the old sheet shape leaks the plant");
    for (const [domain, surf, list, shape, , min] of contract) {
      for (const [name, run] of Object.entries(surf)) {
        let seen = 0;
        for (const p of list()) {
          const c = await run(p);
          if (!c) continue;
          seen++;
          assert.deepEqual(leaks(c), [], `${name} (validator plant): ${JSON.stringify(p)} → ${JSON.stringify(c.body)}`);
          checkShape(c, `${name} plant`, shape);
        }
        assert.ok(seen >= min, `${domain} ${name}: refusals under the plant (${seen})`);
      }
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
  const adminPersona = inboundPersonaUpdates({ personaConfig: { greeting: { mode: "zzz" } } }, IN_PERSONA_ROW, true);
  assert.ok(adminPersona && "error" in adminPersona && /^persona\.greeting\.mode: ./.test(String(adminPersona.error.body.fields?.[0])), "admin persona: full text");
  const adminOutPersona = planOutboundAgentPatch({ personaConfig: { [PLANT_KEY]: 1 } }, OUT_AGENT_ROW, true);
  assert.ok("error" in adminOutPersona && JSON.stringify(adminOutPersona.error.body).includes(PLANT_KEY), "admin outbound persona: full text");
  const adminSheet = planCappedSheetWrite(SHEET_ROW, { locations: [{ ...LOC, id: PLANT_KEY }, { ...LOC, id: PLANT_KEY }] }, "admin");
  assert.ok(!adminSheet.ok && "fields" in adminSheet && adminSheet.fields.some((f) => f.includes(`duplicate id "${PLANT_KEY}"`)), "admin sheet: full text");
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
  // Persona + sheet: the tenant routes reaching their planners, in GATED, each pinned to a surface.
  const CONTRACT_ROUTES: { route: string; method: "POST" | "PUT" | "PATCH"; surface: string }[] = [
    { route: "/api/dashboard/config", method: "PUT", surface: "personaInbound" },
    { route: "/api/dashboard/outbound-agents", method: "POST", surface: "personaOutbound" },
    { route: "/api/dashboard/outbound-agents/[id]", method: "PATCH", surface: "outboundAgentPatch" },
    { route: "/api/dashboard/company-sheet", method: "PUT", surface: "companySheet" },
  ];
  for (const r of CONTRACT_ROUTES) {
    const g = GATED.find((x) => x.path === r.route);
    assert.ok(g && g.methods.includes(r.method), `${r.method} ${r.route} is a GATED route`);
    assert.ok(r.surface in personaSurfaces || r.surface in sheetSurfaces, `${r.route}: surface exists`);
  }
  // The welcome step fills an empty sheet's name through planSheetWrite; a refusal is only
  // skipped (the sheet stays without a name). Pinned: the plan's error never reaches a response.
  const NO_REFUSAL_ROUTE = "/api/onboarding/profile";
  assert.doesNotMatch(readFileSync(path.join(ROOT, "app/api/onboarding/profile/route.ts"), "utf8"), /plan\??\.(error|fields|status)|fields:/, `${NO_REFUSAL_ROUTE} never answers with a planner refusal`);
  const CONTRACT_CALLERS = /inboundPersonaUpdates|outboundPersonaUpdates|planOutboundAgentPatch|planCappedSheetWrite|planSheetWrite/;
  const contractRouteFiles = walk(path.join(ROOT, "app", "api")).filter((f) => !f.includes(`${path.sep}admin${path.sep}`) && CONTRACT_CALLERS.test(readFileSync(f, "utf8")));
  for (const f of contractRouteFiles) {
    const url = urlOf(f).replace(/^\/app/, "").replace(/\/\[locale\]/, "");
    assert.ok(url === NO_REFUSAL_ROUTE || CONTRACT_ROUTES.some((r) => r.route === url), `route ${url} calls a persona / sheet planner and is not in CONTRACT_ROUTES`);
  }
  assert.ok(contractRouteFiles.length >= CONTRACT_ROUTES.length, `the walker sees the contract routes (${contractRouteFiles.length})`);
  // The sheet route passes an audience (a tenant gets the neutral ids).
  assert.match(readFileSync(path.join(ROOT, "app/api/dashboard/company-sheet/route.ts"), "utf8"), /planCappedSheetWrite\([^)]*,\s*\(await sessionIsAdmin\(\)\) \? "admin" : "tenant"\)/, "company-sheet route: audience from the session");
  const contractLibCallers = walk(path.join(ROOT, "lib")).filter((f) => /\b(inboundPersonaUpdates|outboundPersonaUpdates|planSheetWrite|planCappedSheetWrite)\(/.test(readFileSync(f, "utf8"))).map(rel).sort();
  // lib/voice-try/seed.ts: the public try's FIXED sheet, built through planSheetWrite (audience
  // admin) at seed time. Its refusal only THROWS (no response body): the try handler maps any
  // ensureAccount throw to the neutral 503 « unavailable ». Pinned: it never builds a response.
  assert.doesNotMatch(readFileSync(path.join(ROOT, "lib/voice-try/seed.ts"), "utf8"), /NextResponse|Response\.json|fields:\s*\[/, "the try seed never puts a planner refusal in a response");
  // lib/call-centres-api/agent-row.ts: its input was checked before, so a refusal only THROWS, with
  // a fixed text (the route answers its neutral 503). Pinned: the refusal's own text goes nowhere.
  const agentRow = readFileSync(path.join(ROOT, "lib/call-centres-api/agent-row.ts"), "utf8");
  assert.match(agentRow, /if \(!result \|\| "error" in result\) throw new Error\("agent refused by the shared rules"\);/, "the app's agent: a planner refusal throws a fixed text");
  assert.doesNotMatch(agentRow, /NextResponse|Response\.json|\.error\b|fields:/, "the app's agent never puts a planner refusal in a response");
  assert.match(agentRow, /updatesOf\(\s*outboundPersonaUpdates\(/, "the app's agent: the planner's result goes through that throw");
  assert.deepEqual(contractLibCallers, ["lib/call-centres-api/agent-row.ts", "lib/knowledge/store.ts", "lib/locations-cap.ts", "lib/outbound-agents/patch.ts", "lib/persona/store.ts", "lib/voice-try/seed.ts"], "a NEW lib caller of the persona / sheet planners must be added here (and probed above)");
  console.log(`ok: 4. coverage: ${VALIDATOR_ROUTES.length} routes in GATED, ${routeFiles.length} route files pinned, lib callers pinned; persona/sheet: ${CONTRACT_ROUTES.length} routes, ${contractRouteFiles.length} files`);

  // ── 5. Static taint: a validator result's text flowing into a response body ──
  // Raw `fields: [x.error]` (validator text) is only allowed where a builder / audience guards it,
  // or where the text is zod prose with no supplier vocabulary (waivers with a reason).
  const TAINT = /fields:\s*\[\s*[A-Za-z_.]+\.error\s*\]/;
  const WAIVERS: Record<string, string> = {
    "lib/voice/store.ts": "admin branch only: `isAdmin ? [merged.error] : refusalFields(...)`",
  };
  const tainted = [...walk(path.join(ROOT, "lib")), ...walk(path.join(ROOT, "app", "api"))].filter((f) => TAINT.test(readFileSync(f, "utf8"))).map(rel).sort();
  for (const f of tainted) assert.ok(f in WAIVERS, `${f}: validator text in a response body without a builder: use lib/api/refusal.ts or add a waiver with a reason`);
  assert.ok(TAINT.test("fields: [merged.error]"), "presence: the taint scan sees the old shape");
  const store = readFileSync(path.join(ROOT, "lib/voice/store.ts"), "utf8");
  assert.match(store, /isAdmin \? \[merged\.error\] : refusalFields/, "the store's raw text is behind the audience");
  assert.match(readFileSync(path.join(ROOT, "lib/persona/store.ts"), "utf8"), /refusalFields\(\[merged\.error\], isAdmin \? "admin" : "tenant", personaWireId\)/, "persona: the validator text goes through the builder");
  assert.match(readFileSync(path.join(ROOT, "lib/knowledge/store.ts"), "utf8"), /fields: refusalFields\(raw, audience, sheetWireId\)/, "company sheet: every refusal goes through the builder");
  console.log(`ok: 5. static taint: ${tainted.length} waived file(s), none unguarded`);

  console.log("ALL VALIDATOR-TEXT-WIRE TESTS PASSED");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

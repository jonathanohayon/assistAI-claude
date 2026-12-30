// PATCH /api/vox/connectors/[id]/save (lib/connectors/agent-save.ts), without
// a database: fake deps, a fake patchConnector that asks its step to
// prepare, then to write on a fake tx over a STAGED copy of the rows (commit = the staged rows
// become the rows; rollback = discarded, and counted).
//   1. voice absent → exactly today's connector PATCH (the same patch call,
//      no voice step, the outcome's status + body passed as is);
//   2. agent {} + voice → exactly today's voice PATCH (status, body = the
//      `view`, the stored bytes, the rate limit, every refusal), on twin states;
//   3. both → both written, in ONE transaction (one commit, the voice written
//      on the connector's tx);
//   4. a stale voice (the compare-and-set misses) → 409 today's body +
//      sentenceKey, the whole transaction rolled back: the connector row
//      UNCHANGED;
//   5. a refused connector body → 400 as today, nothing written, nothing
//      consumed; agent.voiceConfig with voice → 400; envelope errors;
//   6. guards: the gate's refusal and the site guard answer first (nothing
//      read); another account's connector → 404, nothing written; a non-vox
//      account → 404; ?asUserId by an admin → the admin viewer.
// Run with:  npx tsx scripts/tests/vox-agent-save.test.ts

import assert from "node:assert/strict";

import { NextRequest } from "next/server";
import type { OpenedStyles, StyleViewer } from "tamara-voice/ui-core/voice-style";

import { AGENT_SAVE_STALE_SENTENCE_KEY } from "../../lib/connectors/agent-save-contract";
import { voxAgentSave, type AgentSaveDeps } from "../../lib/connectors/agent-save";
import type { ConnectorPatch } from "../../lib/connectors/validate";
import { PATCH_ROLLED_BACK, type ConnectorActor, type PatchStep, type Tx, type WriteOutcome } from "../../lib/connectors/write";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import { saveConnectorVoice, type ConnectorVoiceDeps } from "../../lib/voice/connector-voice-save";
import { engineTagFor, NULL_VOICE_CONFIG_IF_MATCH, voiceConfigIfMatch, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";

globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const UID = "00000000-0000-4000-8000-00000000a001";
const OTHER = "00000000-0000-4000-8000-00000000a002";
const CID = "00000000-0000-4000-8000-00000000c001";
const TAG = engineTagFor("openai", "mock-model-1");
const accountVoice: unknown = { ...DEFAULT_VOICE, engine: "openai", advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime" } };

type Row = { userId: string; name: string; enabled: boolean; voiceConfig: unknown };
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function world() {
  const s = {
    rows: new Map<string, Row>(),
    site: "vox" as string | null,
    consumed: 0,
    commits: 0,
    rollbacks: 0,
    patchCalls: [] as { actor: ConnectorActor; id: string; patch: ConnectorPatch; step: boolean }[],
    voiceWritesOnTx: [] as string[],
    voiceWritesOnPool: 0,
    viewers: [] as StyleViewer[],
    gate: null as null | Response,
    siteRefused: false,
    actor: { userId: UID, sessionIsAdmin: false, viaAsUserId: false } as ConnectorActor,
    bodyRead: 0,
  };
  s.rows.set(CID, { userId: UID, name: "Agent one", enabled: true, voiceConfig: null });

  const view = (rows: Map<string, Row>, userId: string, connectorId: string, viewer: StyleViewer): ConnectorVoiceView | null => {
    s.viewers.push(viewer);
    const row = rows.get(connectorId);
    if (!row || row.userId !== userId) return null;
    const ifMatch = row.voiceConfig == null ? NULL_VOICE_CONFIG_IF_MATCH : voiceConfigIfMatch(row.voiceConfig);
    return { profile: null, engine: "openai", model: "mock-model-1", ifMatch, display: { controls: [], languages: [] } };
  };
  // The voice deps read the COMMITTED rows (the pool), as the real ones do.
  const voice: ConnectorVoiceDeps = {
    connector: async (u, c) => {
      const row = s.rows.get(c);
      return row && row.userId === u ? { voiceConfig: row.voiceConfig } : null;
    },
    view: async (u, c, viewer: StyleViewer, opened: OpenedStyles) => (void opened, view(s.rows, u, c, viewer)),
    accountVoice: async () => accountVoice,
    opened: async () => ({}),
    consume: async () => {
      s.consumed++;
      return { ok: true };
    },
    write: async (u, c, expected, next) => {
      s.voiceWritesOnPool++;
      const row = s.rows.get(c);
      if (!row || row.userId !== u || JSON.stringify(row.voiceConfig ?? null) !== JSON.stringify(expected ?? null)) return false;
      row.voiceConfig = clone(next);
      return true;
    },
    logError: async () => {},
    engineChoiceOn: () => false,
  };

  // The fake transaction: staged rows; the tx object names them.
  let staged: Map<string, Row> | null = null;
  const TX = { fake: "tx" } as unknown as Tx;
  const patch = async (actor: ConnectorActor, id: string, p: ConnectorPatch, step?: PatchStep): Promise<WriteOutcome> => {
    s.patchCalls.push({ actor, id, patch: p, step: !!step });
    // As patchConnector: its own refusals first, then the step's checks (no transaction open), then both writes.
    if (step && s.rows.get(id)?.userId === actor.userId && (await step.prepare()) === "rollback") {
      s.rollbacks++;
      return PATCH_ROLLED_BACK;
    }
    staged = new Map([...s.rows].map(([k, v]) => [k, clone(v)]));
    const row = staged.get(id);
    if (!row || row.userId !== actor.userId) {
      staged = null;
      s.rollbacks++;
      return { ok: false, status: 404, body: { error: "not_found" } };
    }
    if (p.name !== undefined) row.name = p.name;
    if (p.enabled !== undefined) row.enabled = p.enabled;
    if (p.voiceConfig !== undefined) row.voiceConfig = p.voiceConfig;
    if (step) {
      if ((await step.write(TX, id)) === "rollback") {
        staged = null;
        s.rollbacks++;
        return PATCH_ROLLED_BACK;
      }
    }
    s.rows = staged;
    staged = null;
    s.commits++;
    return { ok: true, status: 200, body: { connector: { id, name: s.rows.get(id)!.name }, page: { connectors: [] } } };
  };
  const deps: AgentSaveDeps = {
    gate: async () => (s.gate ? { ok: false, response: s.gate } : { ok: true, actor: s.actor }),
    siteRefusal: async () => (s.siteRefused ? new Response(null, { status: 404 }) : null),
    patch,
    accountSite: async () => s.site,
    voice,
    writeIn: async (tx, u, c, expected, next) => {
      assert.equal(tx, TX, "the voice is written on the connector's transaction");
      assert.ok(staged, "inside the open transaction");
      s.voiceWritesOnTx.push(c);
      const row = staged!.get(c);
      if (!row || row.userId !== u || JSON.stringify(row.voiceConfig ?? null) !== JSON.stringify(expected ?? null)) return false;
      row.voiceConfig = clone(next);
      return true;
    },
  };
  return { s, deps, voice, view, staged: () => staged };
}

const req = (body: unknown, raw?: string) =>
  new NextRequest("http://localhost/api/vox/connectors/x/save", { method: "PATCH", body: raw ?? JSON.stringify(body), headers: { "content-type": "application/json" } });
const voiceReq = (body: unknown) => new Request("http://localhost/api/vox/connectors/x/voice", { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const voiceBody = (profile: unknown = { style: { speed: 3 } }, ifMatch = NULL_VOICE_CONFIG_IF_MATCH) => ({ profile, engineTag: TAG, ifMatch });
const answer = async (r: Response) => ({ status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text() });

/** Every section runs (a mutant names each section it turns red); any red fails the run. */
const failed: number[] = [];
async function section(n: number, fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    failed.push(n);
    console.error(`FAIL section ${n}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function main() {
  // ── 1. voice absent → today's connector PATCH ───────────────────────────
  await section(1, async () => {
    const { s, deps } = world();
    const r = await voxAgentSave(req({ agent: { name: "Renamed" } }), CID, deps);
    assert.deepEqual(await answer(r), { status: 200, body: { connector: { id: CID, name: "Renamed" }, page: { connectors: [] } } }, "today's connector 200 body, nothing added");
    assert.equal(s.patchCalls.length, 1);
    assert.equal(s.patchCalls[0].step, false, "the ONLY-EDITED rule: an untouched voice → no voice step at all");
    assert.deepEqual(s.patchCalls[0].patch, { name: "Renamed", rotateSecret: false, acknowledgeLegacyConversion: false }, "today's parseConnectorPatch value");
    assert.equal(s.consumed, 0, "no voice rate limit consumed");
    assert.equal(s.rows.get(CID)!.voiceConfig, null, "the voice untouched");
    assert.equal(s.rows.get(CID)!.name, "Renamed");
    // A connector refusal passes through as is (status + body).
    const { deps: d2 } = world();
    const r2 = await voxAgentSave(req({ agent: {} }), "00000000-0000-4000-8000-00000000c999", d2);
    assert.deepEqual(await answer(r2), { status: 404, body: { error: "not_found" } }, "today's 404 body");
    console.log("ok: 1. voice absent = today's connector PATCH (no voice step, same body / status)");
  });

  // ── 2. agent {} + voice → today's voice PATCH, on twin states ──────────
  await section(2, async () => {
    const cases: { name: string; voice: unknown; stored?: unknown }[] = [
      { name: "a first save", voice: voiceBody() },
      { name: "an unknown voice (400 invalid_profile)", voice: voiceBody({ voiceId: "nobody" }) },
      { name: "a bad body (400 invalid_body)", voice: { profile: {}, engineTag: TAG } },
      { name: "engine / model from the browser (400)", voice: voiceBody({ engine: "openai" }) },
      { name: "another engine (409 engine_changed)", voice: { ...voiceBody(), engineTag: "nope" } },
      { name: "a stale ifMatch (409 stale)", voice: voiceBody({ style: { speed: 3 } }, "stale-tag") },
    ];
    for (const c of cases) {
      const today = world();
      const todayRes = await answer(await saveConnectorVoice(voiceReq(c.voice), { userId: UID, connectorId: CID, viewer: "tenant", site: "vox" }, today.voice));
      const now = world();
      const nowRes = await answer(await voxAgentSave(req({ agent: {}, voice: c.voice }), CID, now.deps));
      assert.equal(nowRes.status, todayRes.status, `${c.name}: today's status`);
      if (todayRes.status === 200) {
        const b = nowRes.body as Record<string, unknown>;
        assert.deepEqual(b.view, todayRes.body, `${c.name}: view = today's voice 200 body`);
        assert.deepEqual(Object.keys(b).sort(), ["connector", "page", "view"], `${c.name}: the connector's 200 body + view`);
      } else if (todayRes.status === 409 && (todayRes.body as { error: string }).error === "stale") {
        assert.deepEqual(nowRes.body, { ...(todayRes.body as object), sentenceKey: AGENT_SAVE_STALE_SENTENCE_KEY }, `${c.name}: today's 409 + sentenceKey`);
      } else {
        assert.deepEqual(nowRes.body, todayRes.body, `${c.name}: today's body`);
        // Paths-only refusals: /save's voice part names the failing field like the voice PATCH.
        if (c.name.startsWith("an unknown voice")) assert.deepEqual(nowRes.body, { error: "invalid_profile", fields: ["voice.voiceId"] }, `${c.name}: names its path`);
        if (c.name.startsWith("engine / model")) assert.deepEqual(nowRes.body, { error: "invalid_body", fields: ["voice.engine"] }, `${c.name}: names its path`);
      }
      assert.equal(JSON.stringify(now.s.rows.get(CID)), JSON.stringify(today.s.rows.get(CID)), `${c.name}: the same row (same voice bytes, the connector untouched)`);
      assert.equal(now.s.consumed, today.s.consumed, `${c.name}: the rate limit consumed as today`);
      assert.equal(now.s.voiceWritesOnTx.length, today.s.voiceWritesOnPool, `${c.name}: the same writes (on the tx now)`);
      if (todayRes.status !== 200) assert.equal(now.s.commits, 0, `${c.name}: nothing committed`);
    }
    console.log(`ok: 2. agent {} + voice = today's voice PATCH (${cases.length} cases: status, body, stored bytes, limit, writes)`);
  });

  // ── 3. both → both written in ONE transaction ───────────────────────────
  await section(3, async () => {
    const { s, deps } = world();
    const r = await answer(await voxAgentSave(req({ agent: { name: "Both", enabled: false }, voice: voiceBody() }), CID, deps));
    assert.equal(r.status, 200);
    const row = s.rows.get(CID)!;
    assert.equal(row.name, "Both");
    assert.equal(row.enabled, false);
    assert.equal((row.voiceConfig as { version: number }).version, 2, "the voice written");
    assert.equal(s.commits, 1, "ONE commit");
    assert.equal(s.patchCalls.length, 1, "ONE connector call");
    assert.deepEqual(s.voiceWritesOnTx, [CID], "the voice on the connector's transaction");
    assert.equal(s.voiceWritesOnPool, 0, "never outside it");
    assert.equal(s.consumed, 1, "the voice limit consumed once");
    assert.equal((r.body as { view: { ifMatch: string } }).view.ifMatch, voiceConfigIfMatch(row.voiceConfig), "view = the saved state");
    console.log("ok: 3. agent + voice: both written, one transaction");
  });

  // ── 4. a stale voice (the compare-and-set misses) → 409, nothing written ─
  await section(4, async () => {
    // Another tab commits the voice after this save read it (here: while its limit is
    // counted), before the compare-and-set: the compare-and-set statement (READ
    // COMMITTED) sees it, so does the 409's fresh view. The race is hooked on the
    // voice's own step (consume), whatever path writes afterwards.
    const w = world();
    const raced = { ...(DEFAULT_VOICE as object), version: 2, marker: "another tab" };
    const consume = w.voice.consume;
    w.voice.consume = async (args) => {
      assert.equal(w.staged(), null, "the voice's checks run with no transaction open");
      w.s.rows.get(CID)!.voiceConfig = clone(raced);
      return consume(args);
    };
    const before = clone(w.s.rows.get(CID)!);
    const r = await answer(await voxAgentSave(req({ agent: { name: "Half" }, voice: voiceBody() }), CID, w.deps));
    assert.equal(r.status, 409);
    const b = r.body as { error: string; view: { ifMatch: string }; sentenceKey: string };
    assert.equal(b.error, "stale", "today's 409 error");
    assert.equal(b.sentenceKey, AGENT_SAVE_STALE_SENTENCE_KEY, "the « changed elsewhere » sentence");
    assert.equal(b.view.ifMatch, voiceConfigIfMatch(raced), "view = the CURRENT saved state (the other tab's)");
    assert.deepEqual(Object.keys(b).sort(), ["error", "sentenceKey", "view"]);
    assert.equal(w.s.rows.get(CID)!.name, before.name, "the connector row UNCHANGED (no half-save)");
    assert.equal(w.s.rows.get(CID)!.enabled, before.enabled);
    assert.equal(w.s.commits, 0, "nothing committed");
    assert.equal(w.s.rollbacks, 1, "the transaction rolled back");
    console.log("ok: 4. a stale voice: 409 today's body + sentenceKey, rolled back, the connector unchanged");
  });

  // ── 5. refused bodies → nothing written ─────────────────────────────────
  await section(5, async () => {
    const refusals: { name: string; body: unknown; raw?: string; want: unknown }[] = [
      { name: "a refused connector body", body: { agent: { phoneNumberId: "x" }, voice: voiceBody() }, want: { error: "number_not_editable", fields: ["phoneNumberId"] } },
      { name: "a bad connector field", body: { agent: { name: 3 }, voice: voiceBody() }, want: { error: "invalid_body", fields: ["name"] } },
      { name: "agent.voiceConfig with voice", body: { agent: { voiceConfig: null }, voice: voiceBody() }, want: { error: "invalid_body", fields: ["voiceConfig"] } },
      { name: "no agent", body: { voice: voiceBody() }, want: { error: "invalid_body", fields: ["agent"] } },
      { name: "an unknown envelope key", body: { agent: {}, extra: 1 }, want: { error: "invalid_body", fields: ["extra"] } },
      { name: "not JSON", body: null, raw: "{", want: { error: "invalid_body", fields: [] } },
    ];
    for (const c of refusals) {
      const { s, deps } = world();
      const before = JSON.stringify(s.rows.get(CID));
      const r = await answer(await voxAgentSave(req(c.body, c.raw), CID, deps));
      assert.deepEqual(r, { status: 400, body: c.want }, c.name);
      assert.equal(s.patchCalls.length, 0, `${c.name}: the connector never called`);
      assert.equal(s.consumed, 0, `${c.name}: no limit consumed`);
      assert.equal(JSON.stringify(s.rows.get(CID)), before, `${c.name}: nothing written`);
    }
    // A connector refusal INSIDE the transaction (another account's id): the voice never runs.
    const { s, deps } = world();
    const r = await answer(await voxAgentSave(req({ agent: { name: "X" }, voice: voiceBody() }), "00000000-0000-4000-8000-00000000c999", deps));
    assert.deepEqual(r, { status: 404, body: { error: "not_found" } }, "the connector's refusal first");
    assert.equal(s.consumed, 0, "the voice limit not consumed");
    console.log(`ok: 5. refused bodies (${refusals.length + 1}): today's 400 / 404, nothing written, nothing consumed`);
  });

  // ── 6. guards / ownership ───────────────────────────────────────────────
  await section(6, async () => {
    // The gate's refusal (401 / 403 email_unverified / 404 connectors_write_off) first, nothing read.
    for (const g of [Response.json({ error: "Unauthorized" }, { status: 401 }), Response.json({ error: "email_unverified" }, { status: 403 })]) {
      const { s, deps } = world();
      s.gate = g;
      const r = await voxAgentSave(req({ agent: { name: "X" }, voice: voiceBody() }), CID, deps);
      assert.equal(r, g, "the gate's own response");
      assert.equal(s.patchCalls.length + s.consumed, 0, "nothing read");
    }
    // The site guard (a non-vox account): 404, nothing read.
    {
      const { s, deps } = world();
      s.siteRefused = true;
      const r = await voxAgentSave(req({ agent: { name: "X" } }), CID, deps);
      assert.equal(r.status, 404);
      assert.equal(s.patchCalls.length, 0);
    }
    // The voice part on a non-vox tenant (today's voice route: 404 empty): rolled back.
    {
      const { s, deps } = world();
      s.site = "reception";
      const r = await voxAgentSave(req({ agent: { name: "X" }, voice: voiceBody() }), CID, deps);
      assert.deepEqual(await answer(r), { status: 404, body: "" });
      assert.equal(s.rows.get(CID)!.name, "Agent one", "the connector rolled back");
      assert.equal(s.consumed, 0);
    }
    // Another account's connector, voice only: 404, nothing written.
    {
      const { s, deps } = world();
      s.rows.get(CID)!.userId = OTHER;
      const r = await voxAgentSave(req({ agent: {}, voice: voiceBody() }), CID, deps);
      assert.equal(r.status, 404);
      assert.equal(s.rows.get(CID)!.voiceConfig, null);
      assert.equal(s.commits, 0);
    }
    // An admin's ?asUserId → the admin viewer; the tenant's own session → tenant.
    for (const [actor, want] of [
      [{ userId: UID, sessionIsAdmin: true, viaAsUserId: true }, "admin"],
      [{ userId: UID, sessionIsAdmin: true, viaAsUserId: false }, "tenant"],
      [{ userId: UID, sessionIsAdmin: false, viaAsUserId: false }, "tenant"],
    ] as const) {
      const { s, deps } = world();
      s.actor = actor;
      assert.equal((await voxAgentSave(req({ agent: {}, voice: voiceBody() }), CID, deps)).status, 200);
      assert.deepEqual([...new Set(s.viewers)], [want], `viewer ${want}`);
    }
    // Absence's presence control: the same world with the voice sent DOES run the voice step.
    {
      const { s, deps } = world();
      await voxAgentSave(req({ agent: {}, voice: voiceBody() }), CID, deps);
      assert.equal(s.patchCalls[0].step, true, "presence control: a sent voice runs the voice step");
    }
    console.log("ok: 6. guards: gate + site first, ownership 404, non-vox 404, admin viewer only via ?asUserId");
  });

  // ── 7. the route table ──────────────────────────────────────────────────
  await section(7, async () => {
    const { GATED } = await import("../../lib/api/write-route-table");
    assert.deepEqual(
      GATED.filter((r) => r.path === "/api/vox/connectors/[id]/save").map((r) => [r.methods, r.gate]),
      [[["PATCH"], "resolveTargetUserId"]],
      "behind the verified gate (connectorsWriteGate → resolveTargetUserId; verified-gate-routes.test.ts drives it)",
    );
    console.log("ok: 7. the write-route table names the route");
  });
  if (failed.length) {
    console.error(`vox-agent-save: FAILED sections ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log("vox-agent-save: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

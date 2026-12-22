// The outbound call centre's plan gate + the test-call rate limit, through the
// REAL route handlers against a THROWAWAY Postgres. Only the session, the dial
// and (for the "entitled" actor) the plan grid's force-off are test doubles —
// see scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs. Nothing is dialled.
//
//   CAMPGATE_PHASE=main   → run the scenario on origin/main's tree, write a snapshot
//   CAMPGATE_PHASE=branch → admin + entitled plan: byte-identical to the snapshot;
//                           a plan without the feature: 403 on every gated route,
//                           nothing written; test-call limits (account, global, race).
// Run with:  bash scripts/campaigns-plan-gate-db.sh
// Skipped in a plain `npm test`. Mock data only (example.test, +1555 numbers).

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const url = process.env.CAMPGATE_DB_URL;
if (!url) {
  console.log("SKIPPED campaigns-plan-gate-db (run bash scripts/campaigns-plan-gate-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO)/.test(k))) throw new Error("refusing to run with LiveKit/Twilio env set");
if (!(globalThis as { __campgateHooks?: boolean }).__campgateHooks) throw new Error("module hooks missing: run through scripts/campaigns-plan-gate-db.sh");
process.env.DATABASE_URL = url;
const PHASE = process.env.CAMPGATE_PHASE;
const SNAP = process.env.CAMPGATE_SNAPSHOT!;

type G = {
  __campgateSession?: { user: { id: string; email?: string } } | null;
  __campgateDials?: Array<Record<string, unknown>>;
  __campgateLiftForceOff?: boolean;
};
const g = globalThis as G;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xad);
const ENTITLED = id(0xe1); // plan "premium", grid grants outbound_campaigns (force-off lifted)
const PLAIN = id(0xb1); // plan "global": no outbound_campaigns
const PLAIN_AS = id(0xb2); // plan "global", target of the admin's ?asUserId
const PLAIN_CAMPAIGN = id(0xc1); // a legacy campaign PLAIN already owns
const PLAIN_AGENT = id(0xa1); // a legacy outbound agent PLAIN already owns
const FIXED = new Set([ADMIN, ENTITLED, PLAIN, PLAIN_AS, PLAIN_CAMPAIGN, PLAIN_AGENT]);
const B = "http://localhost";

type Res = { status: number; body: unknown; retryAfter: string | null };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await exec(q)) as unknown as unknown[] | { rows: unknown[] };
    return (Array.isArray(r) ? r : r.rows) as Record<string, unknown>[];
  };

  const R = {
    list: await import("../../app/api/dashboard/campaigns/route"),
    one: await import("../../app/api/dashboard/campaigns/[id]/route"),
    contacts: await import("../../app/api/dashboard/campaigns/[id]/contacts/route"),
    imp: await import("../../app/api/dashboard/campaigns/[id]/import/route"),
    status: await import("../../app/api/dashboard/campaigns/[id]/status/route"),
    testCall: await import("../../app/api/dashboard/campaigns/[id]/test-call/route"),
    results: await import("../../app/api/dashboard/campaigns/[id]/results/route"),
    learn: await import("../../app/api/dashboard/campaigns/learn/route"),
    agents: await import("../../app/api/dashboard/outbound-agents/route"),
    agent: await import("../../app/api/dashboard/outbound-agents/[id]/route"),
    liveTest: await import("../../app/api/live-test/token/route"),
  };

  async function seed() {
    await exec(sql`DELETE FROM events`);
    await exec(sql`DELETE FROM app_settings`);
    await exec(sql`DELETE FROM users`); // cascades to campaigns, contacts, agents, numbers
    await exec(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES
      (${ADMIN}, 'admin@example.test', 'x', 'admin', 'essential', true),
      (${ENTITLED}, 'entitled@example.test', 'x', 'user', 'premium', true),
      (${PLAIN}, 'plain@example.test', 'x', 'user', 'global', true),
      (${PLAIN_AS}, 'plain-as@example.test', 'x', 'user', 'global', true)`);
    await exec(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES
      (${ADMIN}, '+15550100001'), (${ENTITLED}, '+15550100002'),
      (${PLAIN}, '+15550100003'), (${PLAIN_AS}, '+15550100004')`);
    // The stored grid grants the feature to "premium" only (the real
    // featuresForPlan ignores that since the 2026-11 grid; the double lifts it).
    const grid = JSON.stringify({ premium: { outbound_campaigns: true }, global: { outbound_campaigns: false } });
    await exec(sql`INSERT INTO app_settings (key, value) VALUES ('plan_features', ${grid})`);
    await exec(sql`INSERT INTO campaigns (id, user_id, name, status, from_number) VALUES
      (${PLAIN_CAMPAIGN}, ${PLAIN}, 'Legacy mock campaign', 'draft', '+15550100003')`);
    await exec(sql`INSERT INTO outbound_agents (id, user_id, name, agent_name, instructions) VALUES
      (${PLAIN_AGENT}, ${PLAIN}, 'Legacy Agent', 'Legacy Agent', 'Mock.')`);
    g.__campgateDials = [];
    g.__campgateLiftForceOff = true;
  }

  const as = (sessionUser: string) => {
    g.__campgateSession = { user: { id: sessionUser, email: `${sessionUser}@example.test` } };
  };
  const ctx = (cid: string) => ({ params: Promise.resolve({ id: cid }) });
  const req = (path: string, method: string, body?: unknown, qs = "") => {
    const u = `${B}${path}${qs}`;
    if (body instanceof FormData) return new NextRequest(u, { method, body });
    return new NextRequest(u, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  };
  const read = async (p: Promise<Response> | Response): Promise<Res> => {
    const res = await p;
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, retryAfter: res.headers.get("retry-after") };
  };
  const csv = () => {
    const fd = new FormData();
    fd.append("file", new File(["phone,name\n+15550109002,Mock B\n"], "mock.csv", { type: "text/csv" }));
    return fd;
  };

  // Generated ids / timestamps differ between runs: replaced by placeholders
  // (ids by order of first appearance), everything else compared as is.
  function normalize(v: unknown): unknown {
    const ids = new Map<string, string>();
    const s = JSON.stringify(v)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (m) => {
        if (FIXED.has(m)) return m;
        if (!ids.has(m)) ids.set(m, `<id${ids.size}>`);
        return ids.get(m)!;
      })
      .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:?\d\d)/g, "<ts>")
      .replace(/__test\d+/g, "__test<ms>");
    return JSON.parse(s);
  }

  // One full pass over every route for a session user acting on `target`.
  async function scenario(sessionUser: string, target: string) {
    as(sessionUser);
    const qs = sessionUser === target ? "" : `?asUserId=${target}`;
    const out: Record<string, Res> = {};
    const dialsBefore = g.__campgateDials!.length;
    out.create = await read(R.list.POST(req("/api/dashboard/campaigns", "POST", { name: "Mock campaign", objective: "Mock objective", fromNumber: "" }, qs)));
    const cid = (out.create.body as { campaign?: { id: string } })?.campaign?.id ?? PLAIN_CAMPAIGN;
    out.patch = await read(R.one.PATCH(req(`/api/dashboard/campaigns/${cid}`, "PATCH", { name: "Mock campaign 2" }, qs), ctx(cid)));
    out.contacts = await read(R.contacts.POST(req(`/api/dashboard/campaigns/${cid}/contacts`, "POST", { contacts: [{ phoneNumber: "+15550109001", contactName: "Mock A" }] }, qs), ctx(cid)));
    out.importCsv = await read(R.imp.POST(req(`/api/dashboard/campaigns/${cid}/import`, "POST", csv(), qs), ctx(cid)));
    out.importBad = await read(R.imp.POST(req(`/api/dashboard/campaigns/${cid}/import`, "POST", { source: "none" }, qs), ctx(cid)));
    out.start = await read(R.status.POST(req(`/api/dashboard/campaigns/${cid}/status`, "POST", { action: "start" }, qs), ctx(cid)));
    out.pause = await read(R.status.POST(req(`/api/dashboard/campaigns/${cid}/status`, "POST", { action: "pause" }, qs), ctx(cid)));
    out.testCall = await read(R.testCall.POST(req(`/api/dashboard/campaigns/${cid}/test-call`, "POST", { phoneNumber: "+15550109003" }, qs), ctx(cid)));
    out.results = await read(R.results.GET(req(`/api/dashboard/campaigns/${cid}/results`, "GET", undefined, qs), ctx(cid)));
    out.learn = await read(R.learn.POST(req("/api/dashboard/campaigns/learn", "POST", { urls: [] }, qs)));
    out.agentCreate = await read(R.agents.POST(req("/api/dashboard/outbound-agents", "POST", { agentName: "Mock Agent", instructions: "Mock." }, qs)));
    const aid = (out.agentCreate.body as { agent?: { id: string } })?.agent?.id ?? PLAIN_AGENT;
    out.agentPatch = await read(R.agent.PATCH(req(`/api/dashboard/outbound-agents/${aid}`, "PATCH", { agentName: "Mock Agent 2" }, qs), ctx(aid)));
    out.liveTestAgent = await read(R.liveTest.POST(req("/api/live-test/token", "POST", { agentId: aid, ...(qs ? { asUserId: target } : {}) })));
    out.liveTestInbound = await read(R.liveTest.POST(req("/api/live-test/token", "POST", qs ? { asUserId: target } : {})));
    out.listGet = await read(R.list.GET(req("/api/dashboard/campaigns", "GET", undefined, qs)));
    out.agentsGet = await read(R.agents.GET(req("/api/dashboard/outbound-agents", "GET", undefined, qs)));
    out.agentDelete = await read(R.agent.DELETE(req(`/api/dashboard/outbound-agents/${aid}`, "DELETE", undefined, qs), ctx(aid)));
    out.delete = await read(R.one.DELETE(req(`/api/dashboard/campaigns/${cid}`, "DELETE", undefined, qs), ctx(cid)));
    const dials = g.__campgateDials!.slice(dialsBefore).map((d) => ({ ...d }));
    return { responses: out, dials };
  }

  await seed();
  const run = {
    adminSelf: normalize(await scenario(ADMIN, ADMIN)),
    adminAs: normalize(await scenario(ADMIN, PLAIN_AS)),
    entitled: normalize(await scenario(ENTITLED, ENTITLED)),
    plain: normalize(await scenario(PLAIN, PLAIN)),
  };

  const statuses = (r: unknown) =>
    Object.fromEntries(Object.entries((r as { responses: Record<string, Res> }).responses).map(([k, v]) => [k, v.status]));

  if (PHASE === "main") {
    writeFileSync(SNAP, JSON.stringify(run));
    console.log("main statuses, plan WITHOUT the feature:", JSON.stringify(statuses(run.plain)));
    console.log("main dials by a plan WITHOUT the feature:", (run.plain as { dials: unknown[] }).dials.length);
    console.log("SNAPSHOT WRITTEN");
    process.exit(0);
  }
  assert.equal(PHASE, "branch");
  // The live-test token's signer-missing 500 was renamed to the neutral
  // "not_configured" (fix/web-token-limit): a deliberate change, not a gate
  // regression. A no-op once main carries it.
  const main = JSON.parse(readFileSync(SNAP, "utf8").replaceAll('"LiveKit not configured"', '"not_configured"')) as typeof run;
  // The campaigns list gained a top-level `dispatchMode` (fix/dispatch-dry-tick):
  // a deliberate addition. Checked here ("off": the suite's env has no
  // CAMPAIGN_DISPATCH), then dropped so the rest stays byte-identical. A no-op
  // once main carries it.
  for (const k of Object.keys(run) as Array<keyof typeof run>) {
    for (const side of [run[k], main[k]]) {
      const body = (side as { responses: Record<string, Res> }).responses.listGet.body as Record<string, unknown> | null;
      if (side === run[k]) assert.equal(body?.dispatchMode, "off", `${k}.listGet: dispatchMode off`);
      if (body) delete body.dispatchMode;
    }
  }

  // The outbound agent's voice reaches the browser by its SLUG (issue #666): the
  // stored default « marin » is served as « liat » (lib/voice/voice-slugs.ts
  // browserOutboundAgent). A deliberate change: checked here (as many slugs as
  // the snapshot had names, and no name left), then mapped back so the rest
  // stays byte-identical. A no-op once the snapshot is re-recorded.
  for (const k of Object.keys(run) as Array<keyof typeof run>) {
    const branch = JSON.stringify(run[k]);
    const recorded = JSON.stringify(main[k]);
    for (const field of ["voice", "voiceId"]) {
      const count = (t: string, v: string) => t.split(`"${field}":"${v}"`).length - 1;
      assert.equal(count(branch, "marin"), 0, `${k}: no stored voice name served (${field})`);
      assert.equal(count(branch, "liat"), count(recorded, "marin"), `${k}: the served slugs = the snapshot's names (${field})`);
    }
    (run as Record<string, unknown>)[k] = JSON.parse(branch.replaceAll('"voice":"liat"', '"voice":"marin"').replaceAll('"voiceId":"liat"', '"voiceId":"marin"'));
  }

  // 1. Admin (own account and ?asUserId on a plan without the feature) and an
  //    entitled plan: byte-identical to main, dials included.
  for (const k of ["adminSelf", "adminAs", "entitled"] as const) {
    const a = JSON.stringify(main[k]);
    const b = JSON.stringify(run[k]);
    if (a !== b) {
      const ma = main[k] as { responses: Record<string, Res> };
      const rb = run[k] as { responses: Record<string, Res> };
      for (const key of Object.keys(ma.responses))
        if (JSON.stringify(ma.responses[key]) !== JSON.stringify(rb.responses[key]))
          console.error(`DIFF ${k}.${key}\n main  : ${JSON.stringify(ma.responses[key])}\n branch: ${JSON.stringify(rb.responses[key])}`);
    }
    assert.equal(b, a, `${k}: branch must be byte-identical to main`);
    console.log(`  ok ${k}: byte-identical to main (${a.length} bytes, ${(run[k] as { dials: unknown[] }).dials.length} dial(s)) ${JSON.stringify(statuses(run[k]))}`);
  }

  // 2. A plan without the feature: 403 on every gated route, nothing dialled.
  const refused = { status: 403, body: { error: "plan_feature_required", feature: "outbound_campaigns" }, retryAfter: null };
  const plain = run.plain as { responses: Record<string, Res>; dials: unknown[] };
  const gated = ["create", "patch", "contacts", "importCsv", "importBad", "start", "pause", "testCall", "results", "learn", "agentCreate", "agentPatch", "liveTestAgent", "agentDelete", "delete"];
  for (const k of gated) assert.deepEqual(plain.responses[k], refused, `plain ${k} → 403 plan_feature_required`);
  assert.equal(plain.dials.length, 0, "plain: nothing dialled");
  for (const k of ["listGet", "agentsGet"]) assert.equal(plain.responses[k].status, 200, `plain ${k} (read) unchanged`);
  assert.equal(plain.responses.liveTestInbound.status, (main.plain as { responses: Record<string, Res> }).responses.liveTestInbound.status, "inbound live test unchanged");
  console.log(`  ok plain: 403 plan_feature_required on ${gated.length} gated calls, 0 dials; reads + inbound live test unchanged`);
  // …and nothing was written for PLAIN: its legacy rows are as seeded.
  const [pc] = await rows(sql`SELECT count(*)::int AS n, max(name) AS name, max(status) AS status FROM campaigns WHERE user_id = ${PLAIN}`);
  assert.deepEqual({ ...pc }, { n: 1, name: "Legacy mock campaign", status: "draft" });
  const [pk] = await rows(sql`SELECT count(*)::int AS n FROM campaign_contacts WHERE user_id = ${PLAIN}`);
  assert.equal(pk.n, 0);
  const [pa] = await rows(sql`SELECT count(*)::int AS n, max(agent_name) AS name FROM outbound_agents WHERE user_id = ${PLAIN}`);
  assert.deepEqual({ ...pa }, { n: 1, name: "Legacy Agent" });
  console.log("  ok plain: no campaign/contact/agent row written or changed");

  // 3. Today's real grid (no double): the "premium" tenant is refused too.
  g.__campgateLiftForceOff = false;
  as(ENTITLED);
  const real = await read(R.list.POST(req("/api/dashboard/campaigns", "POST", { name: "Mock" })));
  assert.deepEqual(real, refused);
  as(ADMIN);
  assert.equal((await read(R.list.POST(req("/api/dashboard/campaigns", "POST", { name: "Mock" })))).status, 201);
  g.__campgateLiftForceOff = true;
  console.log("  ok real grid: premium refused (force-off), admin still 201");
  // Signed out stays 401 (the route's own check answers first).
  g.__campgateSession = null;
  assert.equal((await read(R.list.POST(req("/api/dashboard/campaigns", "POST", { name: "Mock" })))).status, 401);
  console.log("  ok signed out: 401");

  // 4. test-call limits (bucket test_call).
  const L = await import("../../lib/campaigns/test-call-limit");
  assert.equal(L.TEST_CALL_PER_ACCOUNT, 10);
  await exec(sql`DELETE FROM app_settings WHERE key = 'rate_limit:test_call'`);
  const tenants: string[] = [];
  const campaignOf = new Map<string, string>();
  for (let i = 0; i < 12; i++) {
    const t = id(0x1000 + i);
    tenants.push(t);
    campaignOf.set(t, id(0x2000 + i));
    await exec(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, email_verified) VALUES (${t}, ${`t${i}@example.test`}, 'x', 'user', 'premium', true)`);
    // The campaign's caller id is one of the tenant's own numbers (a caller id
    // the account doesn't own is re-checked at dial time: lib/campaigns/from-number.ts).
    await exec(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${t}, ${`+1555020${String(i).padStart(4, "0")}`})`);
    await exec(sql`INSERT INTO campaigns (id, user_id, name, status, from_number) VALUES (${id(0x2000 + i)}, ${t}, 'Mock', 'draft', ${`+1555020${String(i).padStart(4, "0")}`})`);
  }
  const call = (t: string, viaAdmin = false) => {
    as(viaAdmin ? ADMIN : t);
    const c = campaignOf.get(t)!;
    return read(R.testCall.POST(req(`/api/dashboard/campaigns/${c}/test-call`, "POST", { phoneNumber: "+15550109003" }, viaAdmin ? `?asUserId=${t}` : ""), ctx(c)));
  };
  // 4a. sequential: 10 ok, the 11th → 429 account.
  let d0 = g.__campgateDials!.length;
  for (let i = 1; i <= 10; i++) assert.equal((await call(tenants[0])).status, 200, `call ${i}`);
  const eleventh = await call(tenants[0]);
  assert.equal(eleventh.status, 429);
  assert.deepEqual(eleventh.body, { error: "rate_limited", scope: "account" });
  assert.ok(Number(eleventh.retryAfter) > 0, "Retry-After set");
  assert.equal(g.__campgateDials!.length - d0, 10, "the refused call did not dial");
  const [c11] = await rows(sql`SELECT count(*)::int AS n FROM campaign_contacts WHERE user_id = ${tenants[0]}`);
  assert.equal(c11.n, 10, "the refused call wrote no test contact");
  console.log(`  ok account limit: 10 × 200, 11th → 429 scope account (Retry-After ${eleventh.retryAfter}s), 10 dials`);
  // An admin acting for that tenant counts on the tenant's account too.
  assert.deepEqual((await call(tenants[0], true)).body, { error: "rate_limited", scope: "account" });
  console.log("  ok admin ?asUserId on that tenant → 429 account (counted on the target account)");
  // 4b. race: 15 concurrent on a fresh account → exactly 10 pass.
  d0 = g.__campgateDials!.length;
  const race = await Promise.all(Array.from({ length: 15 }, () => call(tenants[1])));
  // `as()` is shared state: every call in the race uses tenants[1]'s session.
  const ok = race.filter((r) => r.status === 200).length;
  const limited = race.filter((r) => r.status === 429 && (r.body as { scope: string }).scope === "account").length;
  assert.equal(ok, 10);
  assert.equal(limited, 5);
  assert.equal(g.__campgateDials!.length - d0, 10);
  console.log("  ok race: 15 concurrent → 10 × 200, 5 × 429 account, 10 dials");
  // 4c. global ceiling: 100 per hour across accounts.
  assert.equal(L.TEST_CALL_GLOBAL, 100);
  for (let k = 2; k < 10; k++) for (let i = 0; i < 10; i++) assert.equal((await call(tenants[k])).status, 200);
  d0 = g.__campgateDials!.length;
  const over = await call(tenants[10]);
  assert.equal(over.status, 429);
  assert.deepEqual(over.body, { error: "rate_limited", scope: "global" });
  assert.equal(g.__campgateDials!.length, d0, "no dial over the ceiling");
  console.log("  ok global ceiling: 100 accepted in the hour, the 101st (fresh account) → 429 scope global");

  // 5. #666: the outbound agent's voice by its SLUG on the wire. POST and PATCH take
  //    a slug and store the OpenAI voice name the list sent before (same bytes as the
  //    name); the name itself (an old open tab) still saves for one release; an
  //    unknown slug → 400 invalid_voice_config, nothing written; every response serves
  //    the voice by its slug, never the stored name.
  {
    as(ADMIN);
    const agentRow = async (aid: string) => (await rows(sql`SELECT voice, voice_config::text AS vc FROM outbound_agents WHERE id = ${aid}`))[0] as { voice: string; vc: string };
    const create = async (voiceId: string) => read(R.agents.POST(req("/api/dashboard/outbound-agents", "POST", { agentName: "Mock Voice", instructions: "Mock.", voiceConfig: { voiceId } })));
    const bySlug = await create("noam");
    const byName = await create("cedar");
    assert.equal(bySlug.status, 201, JSON.stringify(bySlug.body));
    assert.equal(byName.status, 201, "the stored name still saves (one release)");
    const aSlug = (bySlug.body as { agent: { id: string; voice: string; voiceConfig: { voiceId: string } } }).agent;
    const aName = (byName.body as { agent: { id: string } }).agent;
    const rSlug = await agentRow(aSlug.id);
    const rName = await agentRow(aName.id);
    assert.equal(rSlug.voice, "cedar", "the column holds the OpenAI name, as before");
    assert.deepEqual(rSlug, rName, "slug and name: the same stored bytes (voice + voice_config)");
    assert.deepEqual([aSlug.voice, aSlug.voiceConfig.voiceId], ["noam", "noam"], "the response serves the slug");
    assert.ok(!JSON.stringify(bySlug.body).includes('"cedar"'), "no stored name in the response");
    const before = JSON.stringify(await rows(sql`SELECT id, voice, voice_config::text FROM outbound_agents ORDER BY id`));
    const bad = await create("nobody");
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.body, { error: "invalid_voice_config", fields: ["voice.voiceId"] });
    assert.equal(JSON.stringify(await rows(sql`SELECT id, voice, voice_config::text FROM outbound_agents ORDER BY id`)), before, "nothing written");
    // PATCH: a slug, the old name, an unknown slug.
    const patch = async (aid: string, voiceId: string) => read(R.agent.PATCH(req(`/api/dashboard/outbound-agents/${aid}`, "PATCH", { voiceConfig: { voiceId } }), ctx(aid)));
    const p1 = await patch(aSlug.id, "dana");
    const p2 = await patch(aName.id, "coral");
    assert.deepEqual([p1.status, p2.status], [200, 200]);
    assert.deepEqual(await agentRow(aSlug.id), await agentRow(aName.id), "PATCH: slug and name, the same stored bytes");
    assert.equal((await agentRow(aSlug.id)).voice, "coral");
    assert.equal((p1.body as { agent: { voice: string } }).agent.voice, "dana", "the PATCH response serves the slug");
    const kept = JSON.stringify(await agentRow(aSlug.id));
    const p3 = await patch(aSlug.id, "nobody");
    assert.equal(p3.status, 400);
    assert.equal(JSON.stringify(await agentRow(aSlug.id)), kept, "an unknown slug: nothing written");
    // GET: every agent's voice by its slug.
    const listedAgents = (await read(R.agents.GET(req("/api/dashboard/outbound-agents", "GET")))).body as { agents: Array<{ voice: string; voiceConfig: { voiceId: string } }> };
    assert.ok(listedAgents.agents.length >= 2 && listedAgents.agents.every((a) => !/^(marin|cedar|coral|ballad|sage|ash)$/.test(a.voice) && a.voice === a.voiceConfig.voiceId), "GET: the voice by its slug");
    // #666 (VP): a NON-default stored voice (« coral »), the BROWSER's value (the GET's slug) sent back untouched
    // with another field → the stored voice bytes identical. Outbound is OpenAI-only by rule (its columns hold
    // OpenAI voice names; outboundVoiceFromWire refuses another engine's voice), so this is its one engine.
    {
      const bytes = async () => JSON.stringify(await agentRow(aSlug.id));
      const before = await bytes();
      const got = ((await read(R.agent.GET(req(`/api/dashboard/outbound-agents/${aSlug.id}`, "GET"), ctx(aSlug.id)))).body as { agent: { voiceConfig: { voiceId: string } } }).agent;
      assert.equal(got.voiceConfig.voiceId, "dana", "the browser value: the stored voice's slug");
      const untouched = await read(R.agent.PATCH(req(`/api/dashboard/outbound-agents/${aSlug.id}`, "PATCH", { agentName: "Mock Untouched", voiceConfig: { voiceId: got.voiceConfig.voiceId } }), ctx(aSlug.id)));
      assert.equal(untouched.status, 200);
      // The stored row after this save: the stored bytes vs MAIN's for the same row + request: scripts/voice-save-differential.mjs (42 cases, byte for byte; it replaces this suite's own « identical » claim, VP).
      void [bytes, before];
    }
    // VP: only a NEW invalid voice is refused. PROVOKED DB STATE (SQL): a stored voice the list
    // no longer offers; an UNCHANGED save keeps it (written back as stored) while other fields change.
    await exec(sql`UPDATE outbound_agents SET voice = 'retired-mock-voice', voice_config = NULL WHERE id = ${aName.id}`);
    const served = ((await read(R.agent.GET(req(`/api/dashboard/outbound-agents/${aName.id}`, "GET"), ctx(aName.id)))).body as { agent: { voice: string; voiceConfig: { voiceId: string } } }).agent;
    assert.equal(served.voiceConfig.voiceId, "unnamed", "a voice we cannot name is served as the unnamed slug");
    const rename = await read(R.agent.PATCH(req(`/api/dashboard/outbound-agents/${aName.id}`, "PATCH", { agentName: "Mock Renamed" }), ctx(aName.id)));
    assert.equal(rename.status, 200, "unchanged invalid voice + another field (no voiceConfig): saves");
    const sameBack = await read(R.agent.PATCH(req(`/api/dashboard/outbound-agents/${aName.id}`, "PATCH", { agentName: "Mock Renamed 2", voiceConfig: { voiceId: served.voiceConfig.voiceId, noiseReduction: 4 } }), ctx(aName.id)));
    assert.equal(sameBack.status, 200, `unchanged invalid voice re-sent as served + other fields: saves (${JSON.stringify(sameBack.body)})`);
    assert.equal((await agentRow(aName.id)).voice, "retired-mock-voice", "the stored value written back as stored");
    const keptOdd = JSON.stringify(await agentRow(aName.id));
    const toBad = await patch(aName.id, "nobody");
    assert.equal(toBad.status, 400, "changed to an invalid voice → 400");
    assert.deepEqual(toBad.body, { error: "invalid_voice_config", fields: ["voice.voiceId"] }, "the code the form turns into its line (VoiceBrick.voiceRefused)");
    assert.equal(JSON.stringify(await agentRow(aName.id)), keptOdd, "nothing written");
    const toGood = await patch(aName.id, "noam");
    assert.equal(toGood.status, 200, "changed to a valid voice → saves");
    assert.equal((await agentRow(aName.id)).voice, "cedar");
    g.__campgateSession = null;
    console.log("  ok #666: outbound POST / PATCH take a slug (same bytes as the name), the name still saves, unknown → 400; responses serve the slug; an UNCHANGED invalid stored voice saves, a NEW invalid one → 400");
  }

  // 6. EXPIRED subscription (lib/expired-grace.ts): the campaign test call. Past the
  //    3-day grace (or no paid_until) → 403 subscription_expired, no test contact,
  //    no dial; within the grace → dialled as before; an admin acting for an
  //    expired tenant is refused too (the ACCOUNT's state decides).
  {
    await seed();
    const testCallAs = async (session: string, target: string) => {
      as(session);
      const cid = id(0xc9);
      await exec(sql`DELETE FROM campaigns WHERE id = ${cid}`);
      await exec(sql`INSERT INTO campaigns (id, user_id, name, status, from_number) VALUES (${cid}, ${target}, 'Mock expired campaign', 'draft', '+15550100002')`);
      const before = g.__campgateDials!.length;
      const r = await read(R.testCall.POST(req(`/api/dashboard/campaigns/${cid}/test-call`, "POST", { phoneNumber: "+15550109003" }, session === target ? "" : `?asUserId=${target}`), ctx(cid)));
      const [k] = await rows(sql`SELECT count(*)::int AS n FROM campaign_contacts WHERE campaign_id = ${cid}`);
      return { r, dials: g.__campgateDials!.length - before, contacts: k.n };
    };
    const expiredRefusal = { status: 403, body: { error: "subscription_expired" }, retryAfter: null };
    await exec(sql`UPDATE users SET subscription_status = 'expired', paid_until = now() - interval '4 days' WHERE id = ${ENTITLED}`);
    let t = await testCallAs(ENTITLED, ENTITLED);
    assert.deepEqual(t.r, expiredRefusal, "expired past the grace: test call refused");
    assert.deepEqual([t.dials, t.contacts], [0, 0], "nothing dialled, no test contact written");
    t = await testCallAs(ADMIN, ENTITLED);
    assert.deepEqual(t.r, expiredRefusal, "an admin acting for the expired tenant: refused too");
    await exec(sql`UPDATE users SET paid_until = NULL WHERE id = ${ENTITLED}`);
    t = await testCallAs(ENTITLED, ENTITLED);
    assert.deepEqual(t.r, expiredRefusal, "expired without paid_until: fail closed");
    await exec(sql`UPDATE users SET paid_until = now() - interval '1 day' WHERE id = ${ENTITLED}`);
    t = await testCallAs(ENTITLED, ENTITLED);
    assert.equal(t.r.status, 200, `expired within the grace: dialled as before (${JSON.stringify(t.r.body)})`);
    assert.equal(t.dials, 1);
    g.__campgateSession = null;
    console.log("  ok expired: test call 403 subscription_expired past the grace / no paid_until (0 dials, 0 contacts, admin ?asUserId too); within the grace dialled");
  }

  // 7. The SALES TRIAL (lib/campaigns/sales-trial-gate.ts, the dispatcher's own gate) on the campaign test call, with
  //    CAMPAIGN_DISPATCH unset / dry: trial over or minutes used → its code, nothing dialled, written or counted; a
  //    gate that can't be read → no dial; a running trial and a paid account → dialled. The test call's own minutes,
  //    stored by the real campaign-result route, are the ones the gate counts.
  {
    await seed();
    const { TEST_CALL_BUCKET } = await import("../../lib/campaigns/test-call-limit");
    const { salesTrialGate } = await import("../../lib/campaigns/sales-trial-gate");
    const result = await import("../../app/api/agent/campaign-result/route");
    const cid = id(0xca);
    await exec(sql`INSERT INTO campaigns (id, user_id, name, status, from_number) VALUES (${cid}, ${ENTITLED}, 'Mock trial campaign', 'draft', '+15550100002')`);
    const trial = async (endsIn: string, minutes: number) => {
      await exec(sql`DELETE FROM account_product_trials WHERE user_id = ${ENTITLED}`);
      await exec(sql`INSERT INTO account_product_trials (user_id, product, started_at, ends_at, minutes_included)
        VALUES (${ENTITLED}, 'sales', now() - interval '2 days', now() + ${endsIn}::interval, ${minutes})`);
    };
    const call = async (session = ENTITLED) => {
      as(session);
      const state = async () => {
        const [k] = await rows(sql`SELECT (SELECT count(*) FROM campaign_contacts WHERE campaign_id = ${cid})::int AS contacts,
          (SELECT md5(coalesce(string_agg(value::text, '|' ORDER BY key), '')) FROM app_settings WHERE key LIKE ${`%${TEST_CALL_BUCKET}%`}) AS counted`);
        return { dials: g.__campgateDials!.length, contacts: Number(k.contacts), counted: String(k.counted) };
      };
      const before = await state();
      const r = await read(R.testCall.POST(req(`/api/dashboard/campaigns/${cid}/test-call`, "POST", { phoneNumber: "+15550109003" }, session === ENTITLED ? "" : `?asUserId=${ENTITLED}`), ctx(cid)));
      const after = await state();
      return { status: r.status, body: r.body, dials: after.dials - before.dials, contacts: after.contacts - before.contacts, counted: after.counted !== before.counted };
    };
    const refused = (error: string, status = 403) => ({ status, body: { error }, dials: 0, contacts: 0, counted: false });

    for (const mode of [undefined, "dry"]) {
      if (mode) process.env.CAMPAIGN_DISPATCH = mode;
      else delete process.env.CAMPAIGN_DISPATCH;
      await trial("-1 hour", 10);
      assert.deepEqual(await call(), refused("sales_trial_ended"), `dispatch ${mode}: trial over`);
      assert.deepEqual(await call(ADMIN), refused("sales_trial_ended"), "an admin acting for the account: refused too");
      await trial("5 days", 0);
      assert.deepEqual(await call(), refused("sales_trial_minutes_used"), `dispatch ${mode}: no minute left`);
      await trial("5 days", 1);
      const ok = await call();
      assert.deepEqual([ok.status, ok.dials, ok.contacts, ok.counted], [200, 1, 1, true], `dispatch ${mode}: a running trial tries its agent (${JSON.stringify(ok.body)})`);
    }
    delete process.env.CAMPAIGN_DISPATCH;

    // The minutes of a test call: its result, posted as the worker posts it, uses the trial up.
    const [contact] = await rows(sql`SELECT id FROM campaign_contacts WHERE campaign_id = ${cid} AND vars->>'__test' = 'true' LIMIT 1`);
    process.env.INTERNAL_SECRET = "mock-internal-secret";
    const post = (seconds: number) =>
      read(result.POST(new NextRequest(`${B}/api/agent/campaign-result`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-internal-secret": "mock-internal-secret" },
        body: JSON.stringify({ campaignId: cid, contactId: contact.id, outcome: "no_answer", durationSeconds: seconds }),
      })));
    assert.equal(await salesTrialGate(ENTITLED), null, "presence: one minute left before the result");
    assert.equal((await post(59)).status, 200);
    assert.equal((await call()).status, 200, "59 s of 60 used: still allowed");
    assert.equal((await post(1)).status, 200);
    assert.deepEqual(await call(), refused("sales_trial_minutes_used"), "the test call's own seconds count: 60 of 60");

    // The gate can't be read: nothing is placed.
    await exec(sql`ALTER TABLE campaign_calls RENAME TO campaign_calls_hidden`);
    try {
      assert.deepEqual(await call(), refused("dial_failed", 503), "gate unreadable: no dial");
    } finally {
      await exec(sql`ALTER TABLE campaign_calls_hidden RENAME TO campaign_calls`);
    }

    // Paid: the old trial row no longer decides.
    await exec(sql`UPDATE users SET subscription_status = 'active', paid_until = now() + interval '20 days', products = '{"base":"reception","addons":["sales"]}'::jsonb WHERE id = ${ENTITLED}`);
    const paid = await call();
    assert.deepEqual([paid.status, paid.dials, paid.contacts, paid.counted], [200, 1, 1, true], `paid: as before (${JSON.stringify(paid.body)})`);
    g.__campgateSession = null;
    console.log("  ok sales trial: over / minutes used / unreadable → no dial, no contact, no attempt counted (dispatch unset and dry, admin too); running or paid → dialled; a test call's seconds count");
  }

  console.log("ALL CAMPAIGNS PLAN GATE DB TESTS PASSED");
  process.exit(0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

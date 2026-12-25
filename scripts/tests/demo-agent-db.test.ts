// The admin-editable demo agent against a THROWAWAY Postgres, through the real routes and the real storage:
//   1. the gates: signed out 401, a tenant 403, on every admin route, nothing written; publishing closed (the real
//      routes as they ship): publish and back refused, nothing written; the parts after it open publishing;
//   2. nothing published: the state, the public questions, the sample's script, the voice try's account and the
//      call's payload are the coffee shop's;
//   3. draft → prepare → publish → back: the revs, exactly what prepare returned, the hour, the last 10 versions;
//   4. what is published drives the sample, the public questions, the voice try's account and the call's payload
//      (key terms, the signed address); an edited row stays a drift;
//   5. the ceiling with requests at the same time; a broken row = no request;
//   6. a row that can't be read → the site still answers; nothing of a text in the events.
// Provoked DB states (declared): app_settings rows aged, broken or deleted; the voice try's rows edited.
// The model is a fake fetch (counted); any other address throws. Mock data only (example.com).
// Run with:  bash scripts/demo-agent-db.sh
import assert from "node:assert/strict";

import { PREPARED, reply, TEXT } from "./fixtures/demo-agent/mock-demo";

const url = process.env.DEMO_AGENT_DB_TEST_URL;
if (!url) {
  console.log("skip: demo agent DB suite (no DEMO_AGENT_DB_TEST_URL — see scripts/demo-agent-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __voiceTryHooks?: boolean }).__voiceTryHooks) throw new Error("module hooks missing: run through scripts/demo-agent-db.sh");
Object.assign(process.env, { DATABASE_URL: url, AUTH_SECRET: "demo-db-mock-auth", INTERNAL_SECRET: "mock-internal", OPENAI_API_KEY: "mock-key", CLIENT_AGENT: "all" });
delete process.env.REALTIME_API_KEY;

/** What every request of the fake supplier bills. */
const USAGE = { input: 100, output: 10 };
/** The fake supplier: every request is counted; what it says is set by each test. */
const model: { requests: number; wait: () => Promise<unknown>; says: (name: string) => unknown } = {
  requests: 0,
  wait: () => Promise.resolve(),
  says: () => ({ known: true, answer: "La carte est à 1 200 euros." }),
};
const PREPARING = (name: string) => (name.includes("prepare") ? reply() : { known: true, answer: "La carte est à 1 200 euros." });
globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
  if (!String(input).startsWith("https://api.openai.com/")) throw new Error(`network disabled: ${String(input)}`);
  model.requests++;
  await model.wait();
  const name = JSON.parse(String(init?.body)).response_format.json_schema.name as string;
  return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(model.says(name)) } }], usage: { prompt_tokens: USAGE.input, completion_tokens: USAGE.output } });
}) as typeof fetch;

const g = globalThis as { __campgateSession?: { user: { id: string } } | null };
const ADMIN = "00000000-0000-4000-8000-0000000000ad";
const TENANT = "00000000-0000-4000-8000-000000000071";

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { DEMO_KEYS, readHistory, readPublished } = await import("../../lib/demo-agent/store");
  const { DEMO_UNKNOWN } = await import("../../lib/demo-agent/contract");
  const { coffeeText } = await import("../../lib/demo-agent/coffee-text");
  const { publicDemo } = await import("../../lib/demo-agent/public");
  const { publishedDemo } = await import("../../lib/demo-agent/published");
  const { DEMO_SPEND_KEY } = await import("../../lib/demo-agent/spend");
  const { answerRequest } = await import("../../lib/demo-agent/answer");
  const { costMicro, demoModelName, worstCaseMicro } = await import("../../lib/demo-agent/model");
  const { SAMPLE_AGENT_URL, sampleAnswer, sampleMachineNames } = await import("../../lib/sample-agent");
  const { signedSampleConnector } = await import("../../lib/sample-agent-token");
  const { ensureTryAccount, TRY_ACCOUNT_ID, TRY_AGENT_CONFIG_ID, TRY_CONNECTOR_ID } = await import("../../lib/voice-try/account");
  const { sameJson, voiceTrySeed } = await import("../../lib/voice-try/seed");
  const { mintVoiceTryToken } = await import("../../lib/live-test/mint");
  const { VOICE_TEST_PARAM } = await import("../../lib/live-test/voice-test-profile");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const routes = {
    state: (await import("../../app/api/admin/demo-agent/route")).GET,
    draft: (await import("../../app/api/admin/demo-agent/draft/route")).PUT,
    ask: (await import("../../app/api/admin/demo-agent/ask/route")).POST,
    prepare: (await import("../../app/api/admin/demo-agent/prepare/route")).POST,
    publish: (await import("../../app/api/admin/demo-agent/publish/route")).POST,
    back: (await import("../../app/api/admin/demo-agent/back/route")).POST,
    original: (await import("../../app/api/admin/demo-agent/original/route")).POST,
  };
  const { handleDemoBack, handleDemoPublish } = await import("../../lib/demo-agent/admin-handler");
  const { demoAdminDeps } = await import("../../lib/demo-agent/deps");
  /** The routes as they are once publishing is open: same storage, same wiring, the one constant apart. */
  const openPublishing = () => {
    routes.publish = (req) => handleDemoPublish(req, ADMIN, { ...demoAdminDeps(), publishOpen: true });
    routes.back = (req) => handleDemoBack(req, ADMIN, { ...demoAdminDeps(), publishOpen: true });
  };
  const publicRead = (await import("../../app/api/public/demo-agent/route")).GET;
  const sample = (await import("../../app/api/public/sample-agent/route")).POST;

  type Row = Record<string, unknown>;
  type Json = { [k: string]: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const rows = async (q: ReturnType<typeof sql>) => Array.from((await db.execute(q)) as unknown as Row[]);
  const call = async (name: Exclude<keyof typeof routes, "state">, body: unknown): Promise<[number, Json]> => {
    const r = await routes[name](new Request(`https://example.com/${name}`, { method: "POST", body: JSON.stringify(body) }));
    return [r.status, await r.json()];
  };
  const state = async (): Promise<Json> => (await routes.state()).json();
  const ask = async (question: string, language = "fr"): Promise<string> => {
    const r = await sample(new Request(SAMPLE_AGENT_URL, { method: "POST", headers: { "x-forwarded-for": "198.51.100.9" }, body: JSON.stringify({ question, language }) }));
    assert.equal(r.status, 200);
    return (await r.json()).answer;
  };
  const demoRows = () => rows(sql`SELECT key, value FROM app_settings WHERE key LIKE 'demo_agent_%' ORDER BY key`);
  /** Waits until the ceiling's row counts every request so far at its real cost: an answer never waits for that correction. */
  const spendSettled = async () => {
    const expected = model.requests * costMicro(demoModelName(), USAGE.input, USAGE.output);
    const until = Date.now() + 10_000;
    for (;;) {
      const [row] = await rows(sql`SELECT value FROM app_settings WHERE key = ${DEMO_SPEND_KEY}`);
      const used = row ? JSON.parse(String(row.value)).usedMicro : null;
      if (used === expected) return;
      if (Date.now() > until) assert.fail(`the spend row did not settle in 10 s: ${used}, expected ${expected}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const clearLimits = () => db.execute(sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:%'`);
  /** Saves, prepares and publishes `text`; the published time. */
  const putOnline = async (text: string): Promise<string> => {
    await clearLimits();
    const saved = await call("draft", { text, rev: (await state()).draft.rev });
    assert.equal(saved[0], 200);
    const p = await call("prepare", { rev: saved[1].rev });
    assert.equal(p[0], 200, JSON.stringify(p[1]));
    const done = await call("publish", { preparedId: p[1].preparedId });
    assert.equal(done[0], 200);
    return done[1].published.at;
  };
  /** What a call of the voice try is served. */
  const served = async (locale: "fr" | "en" = "fr"): Promise<Json> => {
    const t = await mintVoiceTryToken({ url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" }, { locale });
    const meta = JSON.parse(String(JSON.parse(Buffer.from(t.token.split(".")[1], "base64url").toString("utf8")).metadata));
    const marker = Buffer.from(JSON.stringify({ connectorId: meta.connectorId, profile: meta.profile }), "utf8").toString("base64url");
    const fx = { ...DRY_INBOUND_EFFECTS, urlCheck: { resolver: async () => [{ address: "93.184.216.34", family: 4 }] } };
    const r = await buildInboundConfig(new URLSearchParams({ userId: meta.userId, [VOICE_TEST_PARAM]: marker }), fx as never);
    assert.equal(r.status, 200);
    return r.json();
  };
  const tryRows = async () => {
    const [u] = await rows(sql`SELECT xmin::text AS x, company_sheet FROM users WHERE id = ${TRY_ACCOUNT_ID}`);
    const [c] = await rows(sql`SELECT id, xmin::text AS x, instructions, business FROM agent_configs WHERE user_id = ${TRY_ACCOUNT_ID}`);
    return { u, c };
  };
  const onSeed = async (seed: ReturnType<typeof voiceTrySeed>) => {
    const { u, c } = await tryRows();
    return c.id === TRY_AGENT_CONFIG_ID && sameJson(u.company_sheet, seed.companySheet) && c.instructions === seed.agentConfig.instructions && sameJson(c.business, seed.agentConfig.business);
  };
  const upgrades = async () => (await rows(sql`SELECT 1 FROM events WHERE event = 'voice_try_seed_upgraded'`)).length;

  for (const [uid, role] of [[ADMIN, "admin"], [TENANT, "user"]]) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_status, email_verified) VALUES (${uid}, ${`${role}@example.com`}, 'x', ${role}, 'active', true)`);
  }

  // ── 1 ─────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("gates: signed out 401, a tenant 403 on the seven admin routes; nothing written, no model request", async () => {
    const bodies = { draft: { text: "x", rev: 0 }, ask: { question: "x", text: "x" }, prepare: { rev: 0 }, publish: { preparedId: "x" }, back: { rev: 0 }, original: {} };
    for (const [session, status] of [[null, 401], [{ user: { id: TENANT } }, 403]] as const) {
      g.__campgateSession = session;
      assert.equal((await routes.state()).status, status);
      for (const [name, body] of Object.entries(bodies)) assert.equal((await call(name as keyof typeof bodies, body))[0], status, name);
    }
    assert.deepEqual(await demoRows(), []);
    assert.equal(model.requests, 0);
    g.__campgateSession = { user: { id: ADMIN } };
  });

  // ── 2 ─────────────────────────────────────────────────────────────────────────────────────────────────────
  let payloadBefore: Json = {};
  await test("nothing published: the coffee shop everywhere, no demo row written, no model request", async () => {
    assert.deepEqual(await state(), {
      draft: { text: coffeeText(), savedAt: null, rev: 0 }, published: null, changed: false, previous: null, limits: { textMax: 20000, questionMax: 500, answerMsMax: 1800 }, spend: { todayUsd: 0, capUsd: 1 }, publishOpen: false,
    });
    assert.deepEqual(await (await publicRead()).json(), publicDemo(null));
    for (const q of ["", "J'ai 400 euros", "Vendez-vous des voitures ?"]) assert.equal(await ask(q), sampleAnswer(q, "fr"));
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.ok(await onSeed(voiceTrySeed()));
    payloadBefore = await served();
    assert.equal(payloadBefore.clientAgent.url, SAMPLE_AGENT_URL, "the plain address");
    assert.deepEqual(payloadBefore.voiceProfile.keyTerms, sampleMachineNames("fr"));
    assert.deepEqual(await demoRows(), []);
    assert.equal(model.requests, 0);
  });

  // ── 3 ─────────────────────────────────────────────────────────────────────────────────────────────────────
  let firstAt = "";
  await test("draft: rev by rev; a stale rev → 409; two saves at once → one wins; the same text again keeps its rev; the site doesn't change", async () => {
    const [s, saved] = await call("draft", { text: "Version A", rev: 0 });
    assert.deepEqual([s, saved.rev], [200, 1]);
    assert.deepEqual(await call("draft", { text: "Version B", rev: 0 }), [409, { error: "draft_changed" }]);
    const two = await Promise.all([call("draft", { text: "Version C", rev: 1 }), call("draft", { text: "Version D", rev: 1 })]);
    assert.deepEqual(two.map((r) => r[0]).sort(), [200, 409]);
    assert.equal((await call("draft", { text: TEXT, rev: 2 }))[1].rev, 3);
    assert.equal((await call("draft", { text: TEXT, rev: 3 }))[1].rev, 3);
    const st = await state();
    assert.deepEqual([st.draft.text, st.changed, st.published], [TEXT, true, null]);
    assert.equal(await ask(""), sampleAnswer("", "fr"));
  });

  const shipped = { publish: routes.publish, back: routes.back };
  openPublishing();
  await test("ask, prepare: an answer from the text; a summary; a failure changes nothing; a prepare of an old draft or more than an hour old can't be published", async () => {
    const [status, { ms, ...said }] = await call("ask", { question: "La carte ?", text: TEXT });
    assert.deepEqual([status, said], [200, { answer: "La carte est à 1 200 euros.", known: true }]);
    assert.ok(Number.isInteger(ms) && ms >= 0 && ms < 15_000, String(ms));
    assert.deepEqual(await call("prepare", { rev: 2 }), [409, { error: "draft_changed" }]);
    model.says = () => ({ ...reply(), name: null });
    assert.deepEqual(await call("prepare", { rev: 3 }), [422, { error: "not_enough", missing: ["name"] }]);
    model.says = PREPARING;
    const [, old] = await call("prepare", { rev: 3 });
    assert.deepEqual(old.summary, PREPARED);
    await call("draft", { text: `${TEXT}\nPlus.`, rev: 3 });
    assert.deepEqual(await call("publish", { preparedId: old.preparedId }), [409, { error: "draft_changed" }]);
    await call("draft", { text: TEXT, rev: 4 });
    assert.deepEqual(await call("publish", { preparedId: old.preparedId }), [409, { error: "draft_changed" }], "the same text, but another rev");
    const [, late] = await call("prepare", { rev: 5 });
    // PROVOKED DB STATE (declared): the kept prepares are 61 minutes older.
    const [{ value }] = await rows(sql`SELECT value FROM app_settings WHERE key = ${DEMO_KEYS.pending}`);
    const aged = (JSON.parse(String(value)) as { at: string }[]).map((p) => ({ ...p, at: new Date(Date.parse(p.at) - 61 * 60_000).toISOString() }));
    await db.execute(sql`UPDATE app_settings SET value = ${JSON.stringify(aged)} WHERE key = ${DEMO_KEYS.pending}`);
    assert.deepEqual(await call("publish", { preparedId: late.preparedId }), [409, { error: "prepare_expired" }]);
    assert.deepEqual(await call("publish", { preparedId: "unknown" }), [409, { error: "prepare_expired" }]);
    assert.equal(await readPublished(), null);
    assert.deepEqual(await call("back", { rev: 5 }), [409, { error: "draft_changed" }], "nothing to go back to");
  });

  Object.assign(routes, shipped);
  await test("publishing closed: an admin with a valid prepared version → 409 publish_closed on publish and back, no row changed, no event, the site unchanged; save, try, original still work", async () => {
    await clearLimits();
    const [s, p] = await call("prepare", { rev: 5 });
    assert.equal(s, 200, "presence: a valid prepared version");
    await spendSettled();
    const before = await demoRows();
    const events = async () => (await rows(sql`SELECT 1 FROM events WHERE event = 'admin_settings_updated'`)).length;
    const said = await events();
    assert.deepEqual(await call("publish", { preparedId: p.preparedId }), [409, { error: "publish_closed" }]);
    assert.deepEqual(await call("back", { rev: 5 }), [409, { error: "publish_closed" }]);
    assert.deepEqual([await demoRows(), await events(), await readPublished()], [before, said, null]);
    assert.deepEqual(await (await publicRead()).json(), publicDemo(null));
    assert.equal((await call("draft", { text: TEXT, rev: 5 }))[0], 200);
    assert.equal((await call("ask", { question: "La carte ?", text: TEXT }))[0], 200);
    assert.deepEqual(await call("original", {}), [200, { published: null }]);
    openPublishing();
  });

  await test("publish: exactly what prepare returned; twice (at the same time too) = once; the event holds no content", async () => {
    await clearLimits();
    const [, p] = await call("prepare", { rev: 5 });
    const both = await Promise.all([call("publish", { preparedId: p.preparedId }), call("publish", { preparedId: p.preparedId })]);
    assert.deepEqual([both[0][0], both[1][0]], [200, 200]);
    assert.deepEqual(both[0][1], both[1][1]);
    firstAt = both[0][1].published.at;
    const v = await readPublished();
    assert.deepEqual([v?.text, v?.prepared, v?.at, v?.version], [TEXT, p.summary, firstAt, 1]);
    assert.equal((await readHistory()).length, 1);
    const st = await state();
    assert.deepEqual([st.published, st.changed, st.previous], [{ at: firstAt }, false, { original: true }]);
    const ev = await rows(sql`SELECT metadata FROM events WHERE event = 'admin_settings_updated'`);
    assert.ok(ev.length >= 1);
    for (const e of ev) assert.deepEqual(e.metadata, { keys: ["demo_agent"] });
  });

  // ── 4 ─────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("published: the sample, the public questions, the voice try's rows (same ids, one upgrade even with two first calls at once) and the call's payload follow it", async () => {
    assert.equal(await ask(""), PREPARED.greeting.fr);
    const n = model.requests;
    assert.equal(await ask("quels sont vos horaires"), PREPARED.questions.fr[1].answer);
    assert.equal(model.requests, n, "a prepared question asks no model");
    assert.equal(await ask("Et la carte de cours ?"), "La carte est à 1 200 euros.");
    assert.equal(model.requests, n + 1);
    assert.deepEqual((await (await publicRead()).json()).questions.en.map((q: { text: string }) => q.text), PREPARED.questions.en.map((q) => q.question));

    assert.deepEqual(await Promise.all([ensureTryAccount(), ensureTryAccount()]), [{ ok: true }, { ok: true }]);
    assert.ok(await onSeed(voiceTrySeed(PREPARED)));
    assert.equal(await upgrades(), 1);
    const before = await tryRows();
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.deepEqual(await tryRows(), before, "already there: nothing written");

    for (const l of ["fr", "en"] as const) {
      const p = await served(l);
      assert.ok(p.instructions.includes(PREPARED.greeting[l]) && !p.instructions.includes("Comptoir"));
      assert.deepEqual(p.voiceProfile.keyTerms, PREPARED.names);
      assert.equal(signedSampleConnector(p.clientAgent.url), TRY_CONNECTOR_ID);
      assert.deepEqual({ ...p.clientAgent, url: SAMPLE_AGENT_URL }, { ...payloadBefore.clientAgent }, "nothing else of the client agent changes");
      // The worker's request at that address is counted for the connector, not for its IP.
      await clearLimits();
      const r = await sample(new Request(p.clientAgent.url, { method: "POST", body: JSON.stringify({ question: "", language: l }) }));
      assert.equal(r.status, 200);
      const [ledger] = await rows(sql`SELECT value FROM app_settings WHERE key LIKE 'rate_limit:sample%'`);
      assert.ok(String(ledger.value).includes(`connector:${TRY_CONNECTOR_ID}`));
    }
    const [k] = await rows(sql`SELECT url FROM connectors WHERE id = ${TRY_CONNECTOR_ID}`);
    assert.equal(k.url, SAMPLE_AGENT_URL, "the stored address is never signed");
  });

  await test("back after the first publication: the scripted coffee shop again, everywhere, its text in the draft; back again: the published version", async () => {
    let st = await state();
    assert.deepEqual(await call("back", { rev: st.draft.rev }), [200, { published: null }]);
    st = await state();
    assert.deepEqual([st.published, st.changed, st.draft.text], [null, false, coffeeText()]);
    assert.deepEqual([st.previous.at, st.previous.summary], [firstAt, PREPARED]);
    assert.equal(await readPublished(), null);
    const n = model.requests;
    for (const q of ["", "J'ai 400 euros", "Vendez-vous des voitures ?"]) assert.equal(await ask(q), sampleAnswer(q, "fr"));
    assert.deepEqual(await (await publicRead()).json(), publicDemo(null));
    assert.equal(model.requests, n, "the scripted sample asks no model");
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.ok(await onSeed(voiceTrySeed(null)));
    assert.deepEqual(await served(), payloadBefore, "the call's payload is the one of before the first publication");

    const [status, body] = await call("back", { rev: st.draft.rev });
    assert.equal(status, 200);
    firstAt = body.published.at;
    st = await state();
    assert.deepEqual([st.draft.text, st.published, st.previous], [TEXT, { at: firstAt }, { original: true }]);
    assert.deepEqual((await readPublished())?.prepared, PREPARED);
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.ok(await onSeed(voiceTrySeed(PREPARED)));
  });

  await test("a second version, then back (its text in the draft too), then back again; a stale rev → 409; the voice try follows each time", async () => {
    const other = { ...PREPARED, name: "Grand Brasier" };
    model.says = (n) => (n.includes("prepare") ? { ...reply(), name: "Grand Brasier" } : { known: false, answer: "" });
    const secondAt = await putOnline(`${TEXT}\nVersion deux.`);
    let st = await state();
    assert.deepEqual([st.previous.at, st.previous.summary], [firstAt, PREPARED]);
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.ok(await onSeed(voiceTrySeed(other)));

    assert.deepEqual(await call("back", { rev: st.draft.rev - 1 }), [409, { error: "draft_changed" }]);
    assert.equal((await call("back", { rev: st.draft.rev }))[0], 200);
    st = await state();
    assert.deepEqual([st.draft.text, st.changed, st.previous.at], [TEXT, false, secondAt]);
    assert.deepEqual((await readPublished())?.prepared, PREPARED);
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.ok(await onSeed(voiceTrySeed(PREPARED)));
    assert.equal((await call("back", { rev: st.draft.rev }))[0], 200);
    assert.equal((await state()).draft.text, `${TEXT}\nVersion deux.`);
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.ok(await onSeed(voiceTrySeed(other)));
  });

  await test("the original, after several versions (twice at once = once): the coffee shop everywhere, the draft untouched; back: the version left", async () => {
    await call("draft", { text: `${TEXT}\nEn cours.`, rev: (await state()).draft.rev });
    const before = await state();
    assert.ok((await readHistory()).length >= 3, "presence: several versions were published");
    assert.deepEqual(await Promise.all([call("original", {}), call("original", {})]), [[200, { published: null }], [200, { published: null }]]);
    let st = await state();
    assert.deepEqual([st.published, st.draft, st.changed], [null, before.draft, true]);
    assert.equal(st.previous.at, before.published.at);
    for (const q of ["", "J'ai 400 euros"]) assert.equal(await ask(q), sampleAnswer(q, "fr"));
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.deepEqual(await served(), payloadBefore);
    assert.deepEqual(await call("original", {}), [200, { published: null }]);
    assert.equal((await state()).previous.at, before.published.at, "already on the original: nothing done");
    assert.equal((await call("back", { rev: st.draft.rev }))[0], 200);
    st = await state();
    assert.deepEqual([st.draft.text, st.previous], [`${TEXT}\nVersion deux.`, { original: true }]);
    assert.deepEqual(await ensureTryAccount(), { ok: true });
  });

  await test("a row edited by hand stays a drift, never overwritten; a version older than the last 10 is still recognised as ours", async () => {
    const { c } = await tryRows();
    // PROVOKED DB STATE (declared): the instructions edited, then put back.
    await db.execute(sql`UPDATE agent_configs SET instructions = ${`${c.instructions}\nedited`} WHERE id = ${TRY_AGENT_CONFIG_ID}`);
    await putOnline(`${TEXT}\nVersion trois.`);
    model.says = PREPARING;
    await putOnline(`${TEXT}\nVersion quatre.`);
    assert.deepEqual(await ensureTryAccount(), { ok: false, drift: ["users", "agent_configs"] });
    assert.equal((await tryRows()).c.instructions, `${c.instructions}\nedited`);
    await db.execute(sql`UPDATE agent_configs SET instructions = ${String(c.instructions)} WHERE id = ${TRY_AGENT_CONFIG_ID}`);
    for (let i = 0; i < 10; i++) await putOnline(`${TEXT}\nVersion ${"x".repeat(i + 1)}.`);
    const h = await readHistory();
    assert.equal(h.length, 10);
    assert.ok(h.every((v) => v.prepared.name === "Studio Mock"), "presence: the version on the rows left the history");
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.ok(await onSeed(voiceTrySeed(PREPARED)));
  });

  // ── 5 ─────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("the ceiling: 12 questions at once with room for 3 → 3 requests, the others the fixed sentence, the prepared questions still answer; the admin is told; 0 = none; a broken row = none", async () => {
    await clearLimits();
    model.says = PREPARING;
    const setSpend = (v: string) => db.execute(sql`INSERT INTO app_settings (key, value) VALUES (${DEMO_SPEND_KEY}, ${v}) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    const text = (await readPublished())!.text;
    const q = (i: number) => `Question ${String(i).padStart(2, "0")} ?`;
    await spendSettled(); // a late correction of an earlier request would lower the new day's count
    await setSpend("{}"); // PROVOKED DB STATE (declared): the day starts again
    process.env.DEMO_AGENT_DAILY_USD = String((worstCaseMicro(answerRequest(text, q(0), "fr")) * 3.5) / 1_000_000);
    try {
      let n = model.requests;
      // The model answers only once the 9 others are back: every reservation is made while 3 are still open.
      let release = () => {};
      const open = new Promise<void>((r) => (release = r));
      model.wait = () => open;
      let back = 0;
      const answers = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(q(i)).then((a) => (++back === 9 && release(), a))));
      model.wait = () => Promise.resolve();
      assert.equal(model.requests - n, 3);
      assert.equal(answers.filter((a) => a === DEMO_UNKNOWN.fr).length, 9);
      await setSpend(JSON.stringify({ day: new Date().toISOString().slice(0, 10), usedMicro: 900_000_000 }));
      n = model.requests;
      assert.equal(await ask("Une autre question ?"), DEMO_UNKNOWN.fr);
      assert.equal(await ask("Quels sont vos horaires ?"), PREPARED.questions.fr[1].answer);
      assert.deepEqual(await call("ask", { question: "x", text: TEXT }), [429, { error: "daily_limit" }]);
      assert.deepEqual(await call("prepare", { rev: (await state()).draft.rev }), [429, { error: "daily_limit" }]);
      await setSpend("{}");
      process.env.DEMO_AGENT_DAILY_USD = "0";
      assert.equal(await ask("Encore une question ?"), DEMO_UNKNOWN.fr);
      delete process.env.DEMO_AGENT_DAILY_USD;
      await setSpend("broken");
      assert.equal(await ask("Et une autre ?"), DEMO_UNKNOWN.fr);
      assert.deepEqual(await call("ask", { question: "x", text: TEXT }), [503, { error: "unavailable" }]);
      assert.equal(model.requests, n, "no request went out");
    } finally {
      delete process.env.DEMO_AGENT_DAILY_USD;
      await setSpend("{}");
    }
  });

  // ── 6 ─────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("an unreadable published row → the last good copy; its removal → the coffee shop again, voice try included; no text, question or answer in any event", async () => {
    await publishedDemo.get();
    // PROVOKED DB STATE (declared): the published row broken, then deleted.
    await db.execute(sql`UPDATE app_settings SET value = '{"text":1}' WHERE key = ${DEMO_KEYS.published}`);
    publishedDemo.invalidate();
    assert.equal(await ask(""), PREPARED.greeting.fr);
    assert.equal((await routes.state()).status, 503);
    await db.execute(sql`DELETE FROM app_settings WHERE key = ${DEMO_KEYS.published}`);
    publishedDemo.invalidate();
    assert.equal(await ask(""), sampleAnswer("", "fr"));
    assert.deepEqual(await ensureTryAccount(), { ok: true });
    assert.ok(await onSeed(voiceTrySeed()));
    assert.deepEqual(await served(), payloadBefore, "the call's payload is the one of before");
    const dump = JSON.stringify(await rows(sql`SELECT message, metadata FROM events`));
    assert.doesNotMatch(dump, /Studio|Brasier|euros|Question|horaires/);
  });
  console.log(`ALL ${passed} DEMO AGENT DB TESTS PASSED`);
}
main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

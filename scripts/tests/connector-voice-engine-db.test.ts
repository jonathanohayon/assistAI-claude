// A connector's chosen voice is the one spoken on every engine, end to end
// against a THROWAWAY Postgres: the REAL connector write (createConnector /
// patchConnector) → the stored voice_config → the REAL inbound payload
// (buildInboundConfig, what /api/agent/session-config serves) → the voice the
// worker would speak (test oracle, fixtures/connector-voice-engine).
//   1. the 18 cases: 6 recommended picks × an OpenAI / Gemini / Grok account
//      (create) = the catalogue's equivalentVoice; the call runs on the
//      account's engine; Gemini / Grok via the override branch, never the
//      gender fallback; 6 distinct voices per engine;
//   2. PATCH cycling the 6 picks on one connector per engine: the same;
//   3. a tenant writing voiceOverrides → 403, nothing written; a save without
//      a voiceId (another field, or no voiceConfig) → voice_config byte-identical;
//   5. read-time mapping: a stored voice WITHOUT an override (pre-#483) ×
//      6 picks × Gemini / Grok → the catalogue's voice named in the payload
//      (override branch, 0 fallbacks), the stored voice never rewritten;
//   6. voiceChoice on GET [id] and on the wizard route: for the 6 options ×
//      3 engines × fr / he / en, each sample is a recording of the call
//      engine's voice; Grok + Hebrew → no sampleUrl, never another engine's;
//   7. a connector created WITHOUT a number (#482) on a Grok account: its
//      voice resolved on the account's engine; after the claimed number is
//      attached (attachClaimedNumber), the call speaks it;
//   4. the admin engine switch (PUT /api/admin/configs/[userId]): the
//      connector's own voice follows, a NULL voice stays NULL, an
//      admin-pinned engine is kept, a soft-deleted row untouched; the call
//      after the switch speaks the equivalent.
// Only the APIs that exist on main are called, so the same file measures
// main: CVOICE_REPORT=1 prints the 18-case table and the failure count
// instead of asserting.
// Plain `npm test` skips it. Run it with:  bash scripts/connector-voice-engine-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.com, +1555).

import assert from "node:assert/strict";

import { workerSpeaks, type WorkerPayload } from "./fixtures/connector-voice-engine/worker-oracle";

const url = process.env.CONNECTOR_VOICE_ENGINE_DB_TEST_URL;
if (!url) {
  console.log("skip: connector voice engine DB part (no CONNECTOR_VOICE_ENGINE_DB_TEST_URL — see scripts/connector-voice-engine-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|EMAIL_FROM|TAMARAVOX|SECRETS_KEY|CLIENT_AGENT|PRODUCT_ORDERS/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/connector-voice-engine-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CLIENT_AGENT = "all";
// A MOCK sealing key (32 bytes of 0x05), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 5).toString("base64");
process.env.SECRETS_KEY_ID = "mockcv";
const REPORT = process.env.CVOICE_REPORT === "1";

// Nothing leaves the process.
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;

type Engine = "openai" | "gemini" | "xai";
const ENGINES: Engine[] = ["openai", "gemini", "xai"];
const PICKS = ["marin", "cedar", "coral", "ballad", "sage", "ash"] as const;
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xc0ad);
const acc = (e: number, i: number) => id(0xc000 + e * 16 + i);
const e164 = (n: number) => `+1555${(7000000 + n).toString()}`;
const HOOK = "https://bot.example.com/hook";
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { createConnector, patchConnector } = await import("../../lib/connectors/write");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { catalogueIdFor, equivalentVoice } = await import("../../lib/voice/catalogue");
  const { catalogueIdOfSlug } = await import("../../lib/voice/voice-label");
  const adminConfig = await import("../../app/api/admin/configs/[userId]/route");

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const check = { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] };
  const fx = { ...DRY_INBOUND_EFFECTS, urlCheck: check };
  const want = (pick: string, engine: Engine) => equivalentVoice(catalogueIdFor("openai", pick)!, engine)!.name;
  // What the picker sends for a pick: its option id on the engine the calls run on
  // (the connector writes refuse a raw engine name or another engine's id).
  const on = (pick: string, engine: Engine) => equivalentVoice(catalogueIdFor("openai", pick)!, engine)!.id;
  const payload = async (phone: string) => {
    const res = await buildInboundConfig(new URLSearchParams({ phone }), fx);
    assert.equal(res.status, 200);
    return (await res.json()) as WorkerPayload;
  };
  const spoken = async (phone: string) => workerSpeaks(await payload(phone));
  const voiceText = async (cid: string) => (await rows<{ v: string | null }>(sql`SELECT voice_config::text AS v FROM connectors WHERE id = ${cid}`))[0].v;
  const tenant = (uid: string) => ({ userId: uid, sessionIsAdmin: false, viaAsUserId: false });
  type Patch = Parameters<typeof patchConnector>[2];
  const P = (p: Partial<Patch>): Patch => ({ rotateSecret: false, acknowledgeLegacyConversion: false, ...p });

  // ── Seed (mock only): one account per (engine, pick), one number each ──
  const paidUntil = new Date(Date.now() + 10 * 86400_000).toISOString();
  const tools = JSON.stringify({
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent: { enabled: false, url: "", mode: "lead", secret: null },
  });
  const seed = async (uid: string, role: string, engine: Engine | null, n: number) => {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
      VALUES (${uid}, ${`${uid.slice(-4)}@connector-voice.example.test`}, 'x', ${role}, 'premium', 'active', 'monthly', ${paidUntil}, true, 'en')`);
    // Creating a connector needs the connect product (409 connect_not_owned): every seeded tenant holds it ({ products } keeps its former grandfathered entries, adds connect).
    if (role !== "admin") await db.execute(sql`UPDATE users SET products = '{"base":"reception_multi","addons":["sales","connect"]}'::jsonb WHERE id = ${uid}`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config, realtime_provider)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'en', ${tools}::jsonb, ${engine === "openai" ? null : engine})`);
    const [{ id: pid }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${e164(n)}) RETURNING id`);
    return pid;
  };
  await seed(ADMIN, "admin", null, 9999);
  const create = async (uid: string, pid: string, voiceConfig: Record<string, unknown> | null | undefined, admin = false) => {
    const r = await createConnector({ userId: uid, sessionIsAdmin: admin, viaAsUserId: admin }, {
      name: "Mock bot", url: HOOK, mode: "lead", phoneNumberId: pid, enabled: true, acknowledgeLegacyConversion: false,
      ...(voiceConfig === undefined ? {} : { voiceConfig }),
    }, check);
    assert.equal(r.status, 201, `create: ${JSON.stringify(r.body)}`);
    return (r.body.connector as { id: string }).id;
  };

  // ── 1. The 18 cases (create) ───────────────────────────────────────────
  const table: Array<{ engine: Engine; pick: string; want: string; got: string; ran: string; branch: string; ok: boolean; forced: string; forcedOk: boolean }> = [];
  const cids: Record<Engine, string[]> = { openai: [], gemini: [], xai: [] };
  for (const [ei, engine] of ENGINES.entries()) {
    for (const [pi, pick] of PICKS.entries()) {
      const uid = acc(ei, pi);
      const pid = await seed(uid, "user", engine, ei * 16 + pi);
      cids[engine].push(await create(uid, pid, { voiceId: on(pick, engine) }));
      const p = await payload(e164(ei * 16 + pi));
      const s = workerSpeaks(p);
      const w = want(pick, engine);
      const ok = s.engine === engine && s.voice === w && s.branch === (engine === "openai" ? "voice-column" : "override");
      // Report only: what the same payload would speak if it ran on the account's engine.
      const forced = workerSpeaks({ ...p, realtimeProvider: engine });
      table.push({ engine, pick, want: w, got: s.voice, ran: s.engine, branch: s.branch, ok, forced: `${forced.voice} (${forced.branch})`, forcedOk: forced.voice === w });
    }
  }
  const failed = table.filter((r) => !r.ok);
  const lines = table.map((r) => `${r.ok ? "PASS" : "FAIL"} ${r.engine.padEnd(6)} ${r.pick.padEnd(6)} want ${r.want.padEnd(7)} got ${r.got.padEnd(7)} on ${r.ran} (${r.branch})${REPORT ? ` | on the account's engine: ${r.forced}${r.forcedOk ? "" : " WRONG"}` : ""}`);
  console.log(`18-case table:\n  ${lines.join("\n  ")}\n${failed.length} of 18 failed${REPORT ? `; if served on the account's engine: ${table.filter((r) => !r.forcedOk).length} of 18 wrong voice` : ""}`);
  for (const engine of ENGINES) {
    console.log(`distinct voices on ${engine}: ${new Set(table.filter((r) => r.engine === engine && r.ran === engine).map((r) => r.got)).size} of 6 (on the account's engine)`);
  }
  if (REPORT) process.exit(0);
  assert.equal(failed.length, 0, "every pick speaks its catalogue equivalent, on the account's engine, via the override on Gemini / Grok");
  for (const engine of ENGINES) assert.equal(new Set(table.filter((r) => r.engine === engine).map((r) => r.got)).size, 6, `${engine}: 6 distinct`);
  console.log("ok: 1. 18 cases through the real write + payload; 6 distinct per engine; never the gender fallback");

  // ── 2. PATCH cycling the 6 picks ───────────────────────────────────────
  for (const [ei, engine] of ENGINES.entries()) {
    const uid = acc(ei, 0);
    const cid = cids[engine][0];
    for (const pick of [...PICKS.slice(1), PICKS[0]]) {
      const r = await patchConnector(tenant(uid), cid, P({ voiceConfig: { voiceId: on(pick, engine) } }), check);
      assert.equal(r.status, 200);
      const s = await spoken(e164(ei * 16));
      assert.deepEqual([s.engine, s.voice], [engine, want(pick, engine)], `patch ${pick} on ${engine}`);
      assert.notEqual(s.branch, "fallback", `patch ${pick} on ${engine}: never the fallback`);
    }
  }
  console.log("ok: 2. PATCH through the 6 picks on each engine: the equivalent, never the fallback");

  // ── 3. Gate, byte-identity ─────────────────────────────────────────────
  for (const [ei, engine] of ENGINES.entries()) {
    const uid = acc(ei, 1);
    const cid = cids[engine][1];
    const before = await voiceText(cid);
    const refused = await patchConnector(tenant(uid), cid, P({ voiceConfig: { voiceId: "ash", advanced: { voiceOverrides: { gemini: "Puck", xai: "leo" } } } }), check);
    assert.equal(refused.status, 403, `${engine}: tenant voiceOverrides refused`);
    assert.equal(refused.body.error, "admin_only");
    assert.equal(await voiceText(cid), before, `${engine}: nothing written`);
    const stored = JSON.parse(before!) as { patience: number };
    assert.equal((await patchConnector(tenant(uid), cid, P({ voiceConfig: { patience: stored.patience } }), check)).status, 200);
    assert.equal(await voiceText(cid), before, `${engine}: a voiceConfig without voiceId (unchanged field) → byte-identical`);
    assert.equal((await patchConnector(tenant(uid), cid, P({ name: "Mock bot renamed" }), check)).status, 200);
    assert.equal(await voiceText(cid), before, `${engine}: no voiceConfig → byte-identical`);
  }
  console.log("ok: 3. tenant voiceOverrides → 403 nothing written; no voiceId → voice_config byte-identical");

  // ── 5. Read-time mapping: a stored voice WITHOUT an override ───────────
  // (as a pre-#483 write stored it: written raw, never through the write path)
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const readTime: string[] = [];
  for (const [ei, engine] of ENGINES.entries()) {
    if (engine === "openai") continue;
    for (const [pi, pick] of PICKS.entries()) {
      const raw = JSON.stringify({ ...DEFAULT_VOICE, voiceId: pick });
      await db.execute(sql`UPDATE connectors SET voice_config = ${raw}::jsonb WHERE id = ${cids[engine][pi]}`);
      const before = await voiceText(cids[engine][pi]);
      const s = await spoken(e164(ei * 16 + pi));
      assert.deepEqual([s.engine, s.voice, s.branch], [engine, want(pick, engine), "override"], `stored ${pick} without override on ${engine}: the catalogue's voice, named in the payload`);
      assert.equal(await voiceText(cids[engine][pi]), before, "read time only: the stored voice is never rewritten");
      readTime.push(`${engine}/${pick}→${s.voice}`);
    }
    assert.equal(new Set(readTime.filter((x) => x.startsWith(engine)).map((x) => x.split("→")[1])).size, 6, `${engine}: 6 distinct`);
  }
  console.log(`ok: 5. stored voices without an override (12 cases, gemini / xai): read-time mapping, 0 fallbacks, nothing rewritten\n  ${readTime.join(" ")}`);

  // ── 6. voiceChoice: the sample's engine = the call's engine ────────────
  // Samples of EVERY engine recorded (OpenAI by name, Gemini / Grok by our
  // id; Grok has no Hebrew, as in production), so a leak would show.
  const { recommendedVoices, catalogueVoice } = await import("../../lib/voice/catalogue");
  const { VOICE_SAMPLE_VERSION } = await import("../../lib/voice/samples");
  const LANGS = ["fr", "he", "en"] as const;
  for (const engine of ENGINES) {
    for (const v of recommendedVoices(engine)) {
      for (const lang of LANGS) {
        if (engine === "xai" && lang === "he") continue;
        const key = engine === "openai" ? v.name : v.id;
        await db.execute(sql`INSERT INTO voice_samples (voice_id, style, language, version, audio_pcm) VALUES (${key}, 'warm', ${lang}, ${VOICE_SAMPLE_VERSION}, '\\x00'::bytea)`);
      }
    }
  }
  const detailRoute = await import("../../app/api/dashboard/connectors/[id]/route");
  const wizardRoute = await import("../../app/api/dashboard/connectors/voice-choice/route");
  type Choice = { current: string | null; options: Array<{ id: string; recommended: boolean; sampleUrl?: string }> };
  const asOwner = (uid: string) => (g.__campgateSession = { user: { id: uid, email: `${uid.slice(-4)}@connector-voice.example.test` } });
  const sampleEngineOk = (choice: Choice, callEngine: Engine, lang: string, label: string) => {
    const rec = choice.options.filter((o) => o.recommended);
    assert.deepEqual(rec.map((o) => o.id).sort(), recommendedVoices(callEngine).map((v) => v.id).sort(), `${label}: the 6 recommended options of the call's engine`);
    for (const o of choice.options) assert.equal(catalogueVoice(o.id)?.engine, callEngine, `${label}: option ${o.id} is a voice of the call's engine`);
    for (const o of rec) {
      if (callEngine === "xai" && lang === "he") {
        assert.equal(o.sampleUrl, undefined, `${label}: Grok + Hebrew has no sample: none, never another engine's`);
        continue;
      }
      const m = /^\/api\/voice\/samples\/([^/]+)\/warm\/([a-z]+)\?v=/.exec(o.sampleUrl ?? "");
      assert.ok(m, `${label}: ${o.id} has a sample`);
      // The URL names the voice's SLUG (#666), never the store key.
      assert.ok(!/^voice-/.test(m![1]) && !catalogueIdFor("openai", m![1]), `${label}: ${o.id}'s sample URL names the slug (${m![1]})`);
      const sampleVoice = catalogueIdOfSlug(m![1]);
      assert.equal(sampleVoice, o.id, `${label}: ${o.id}'s sample is its own voice`);
      assert.equal(catalogueVoice(sampleVoice!)!.engine, callEngine, `${label}: the sample's engine = the call's engine`);
      assert.equal(m![2], lang, `${label}: the account's language`);
    }
    return rec.length;
  };
  let checked = 0;
  // ENGINE × LANGUAGE guard: this section checks the voice screen against the
  // engine the call runs on, for every engine × language. With the default
  // table Gemini / Grok speak no Hebrew, so those calls now fall back to
  // OpenAI (lib/engine-language-guard.ts); a table where every engine speaks
  // fr / he / en keeps each call on its own engine here (restored below).
  await db.execute(sql`INSERT INTO app_settings (key, value) VALUES ('engine_languages_v1', ${JSON.stringify({ openai: { "*": ["fr", "en", "he"] }, gemini: { "*": ["fr", "en", "he"] }, xai: { "*": ["fr", "en", "he"] } })}) ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
  for (const [ei, engine] of ENGINES.entries()) {
    for (const [pi, lang] of LANGS.entries()) {
      const uid = acc(ei, pi);
      await db.execute(sql`UPDATE agent_configs SET primary_language = ${lang} WHERE user_id = ${uid}`);
      asOwner(uid);
      // (a) GET [id]: the connector with its own voice.
      const cid = cids[engine][pi];
      const res = await detailRoute.GET(new NextRequest(`http://localhost/api/dashboard/connectors/${cid}`), { params: Promise.resolve({ id: cid }) });
      assert.equal(res.status, 200);
      const detail = (await res.json()) as { voiceChoice: Choice };
      const callEngine = (await spoken(e164(ei * 16 + pi))).engine;
      assert.equal(callEngine, engine);
      checked += sampleEngineOk(detail.voiceChoice, callEngine, lang, `GET [id] ${engine}/${lang}`);
      assert.equal(detail.voiceChoice.current, catalogueIdFor(engine, want(PICKS[pi], engine)), `GET [id] ${engine}/${lang}: current = the voice callers hear`);
      // (b) the wizard: the account's choice on the account's engine.
      const wiz = await wizardRoute.GET(new NextRequest("http://localhost/api/dashboard/connectors/voice-choice"));
      assert.equal(wiz.status, 200);
      checked += sampleEngineOk(((await wiz.json()) as { voiceChoice: Choice }).voiceChoice, engine, lang, `wizard ${engine}/${lang}`);
    }
  }
  await db.execute(sql`DELETE FROM app_settings WHERE key = 'engine_languages_v1'`);
  // Auth as GET [id]: signed out 401, a non-admin's ?asUserId 403, an admin's 200.
  g.__campgateSession = null;
  assert.equal((await wizardRoute.GET(new NextRequest("http://localhost/api/dashboard/connectors/voice-choice"))).status, 401);
  asOwner(acc(0, 0));
  assert.equal((await wizardRoute.GET(new NextRequest(`http://localhost/api/dashboard/connectors/voice-choice?asUserId=${acc(1, 0)}`))).status, 403);
  asOwner(ADMIN);
  assert.equal((await wizardRoute.GET(new NextRequest(`http://localhost/api/dashboard/connectors/voice-choice?asUserId=${acc(1, 0)}`))).status, 200);
  g.__campgateSession = null;
  console.log(`ok: 6. voiceChoice (GET [id] + the wizard route): ${checked} option checks over 3 engines × fr / he / en; the sample's engine = the call's engine; Grok + he → no sampleUrl; auth 401 / 403 / admin 200`);

  // ── 7. A connector created WITHOUT a number (#482), then its number claimed ──
  // The claim's attach step (attachClaimedNumber, what claimNumber runs in its
  // success transaction) on a mock number row; no provider involved.
  const { attachClaimedNumber } = await import("../../lib/connectors/write");
  const NL = id(0xc7a0);
  await seed(NL, "user", "xai", 700);
  const nlCreate = await createConnector({ userId: NL, sessionIsAdmin: false, viaAsUserId: false }, {
    name: "Mock bot", url: HOOK, mode: "lead", phoneNumberId: null, enabled: true, acknowledgeLegacyConversion: false, voiceConfig: { voiceId: on("ballad", "xai") },
  }, check);
  assert.equal(nlCreate.status, 201, `numberless create: ${JSON.stringify(nlCreate.body)}`);
  const nlId = (nlCreate.body.connector as { id: string }).id;
  const nlStored = JSON.parse((await voiceText(nlId))!) as { voiceId: string; engine: string; advanced: { voiceOverrides: Record<string, string> } };
  assert.deepEqual([nlStored.voiceId, nlStored.engine, nlStored.advanced.voiceOverrides], ["ballad", "auto", { xai: "leo" }], "numberless: the voice resolved on the account's engine (xai override written)");
  const [{ pid: nlPid }] = await rows<{ pid: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${NL}, ${e164(701)}) RETURNING id AS pid`);
  assert.equal(await db.transaction((tx) => attachClaimedNumber(tx, { userId: NL, connectorId: nlId, phoneNumberId: nlPid })), true, "the claimed number attached");
  const nlSpoken = await spoken(e164(701));
  assert.deepEqual([nlSpoken.engine, nlSpoken.voice, nlSpoken.branch], ["xai", "leo", "override"], "after the claim: the call on xai speaks the pick");
  console.log("ok: 7. numberless create on an xai account → stored xai override (ballad → leo); after the claimed number is attached, the call speaks leo (override)");

  // ── 4. The admin engine switch ─────────────────────────────────────────
  process.env.PRODUCT_ORDERS = "on"; // several connectors on one account (this process only)
  const SW = id(0xc5f0);
  const pOwn = await seed(SW, "user", "openai", 500);
  const own = await create(SW, pOwn, { voiceId: on("sage", "openai") });
  const pNull = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${SW}, ${e164(501)}) RETURNING id`);
  const nul = await create(SW, pNull[0].id, undefined);
  const pPin = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${SW}, ${e164(502)}) RETURNING id`);
  const pin = await create(SW, pPin[0].id, { engine: "openai", voiceId: on("ash", "openai") }, true);
  const pDel = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${SW}, ${e164(503)}) RETURNING id`);
  const del = await create(SW, pDel[0].id, { voiceId: on("coral", "openai") });
  await db.execute(sql`UPDATE connectors SET deleted_at = now(), phone_number_id = NULL WHERE id = ${del}`);
  const pinBefore = await voiceText(pin);
  const delBefore = await voiceText(del);
  assert.deepEqual([(await spoken(e164(500))).engine, (await spoken(e164(500))).voice], ["openai", "sage"]);
  const switchTo = async (to: string) => {
    g.__campgateSession = { user: { id: ADMIN, email: "ad@connector-voice.example.test" } };
    const res = await adminConfig.PUT(
      new NextRequest(`http://localhost/api/admin/configs/${SW}`, { method: "PUT", body: JSON.stringify({ realtimeProvider: to }), headers: { "content-type": "application/json" } }),
      { params: Promise.resolve({ userId: SW }) },
    );
    assert.equal(res.status, 200, `switch to ${to}`);
    g.__campgateSession = null;
  };
  for (const to of ["xai", "gemini", "openai"] as Engine[]) {
    await switchTo(to);
    const s = await spoken(e164(500));
    assert.deepEqual([s.engine, s.voice], [to, want("sage", to)], `after the switch to ${to}: the connector speaks the equivalent`);
    assert.notEqual(s.branch, "fallback");
    assert.equal(await voiceText(nul), null, `${to}: a NULL connector voice stays NULL`);
    assert.equal(await voiceText(pin), pinBefore, `${to}: an admin-pinned engine is kept, byte for byte`);
    assert.equal(await voiceText(del), delBefore, `${to}: a soft-deleted connector untouched`);
    const own2 = JSON.parse((await voiceText(own))!) as { engine: string };
    assert.equal(own2.engine, "auto", `${to}: the connector still follows the account`);
  }
  // The NULL connector serves the account's voice on the account's engine.
  const n = await spoken(e164(501));
  assert.equal(n.engine, "openai");
  console.log("ok: 4. the admin engine switch moves the connector's own voice (xai → gemini → openai); NULL stays NULL; pinned / deleted untouched");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

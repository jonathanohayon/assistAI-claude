// Voice sample plans follow OUR engine language table, end to end against a
// THROWAWAY Postgres, through the REAL routes:
//   1. POST /api/admin/voice-samples/generate reads the STORED table (else the
//      defaults): Gemini's plan is 12 under the default table (no Hebrew),
//      18 under a table that lets Gemini speak Hebrew;
//   2. a sample stored for a pair the table now refuses (an orphan) is never
//      served: not by GET /api/voice/samples (tenant or admin), not by the
//      audio route, not as a sampleUrl of the picker (voiceChoiceOn); it is
//      counted in the admin status (`orphaned`) and kept (served again once
//      the table allows the pair);
//   3. styles=warm renders only warm (default: every style); a bad style → 400;
//   4. Grok's TTS limit: a language the table allows but the TTS cannot
//      render is skipped and reported (`unrenderable`);
//   5. ZERO provider calls: the renderers are injected fakes
//      (sampleRenderDeps), fetch is blocked, `ws` is a counting double.
// The session is a test double (fixtures/voice-sample-plans/hooks.mjs).
// Plain `npm test` skips it. Run it with:  bash scripts/voice-sample-plans-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.test).

import assert from "node:assert/strict";

const url = process.env.VOICE_SAMPLE_PLANS_DB_TEST_URL;
if (!url) {
  console.log("skip: voice sample plans DB part (no VOICE_SAMPLE_PLANS_DB_TEST_URL — see scripts/voice-sample-plans-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /OPENAI|REALTIME_API_KEY|XAI|GEMINI|GOOGLE/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __voiceSamplePlansHooks?: boolean }).__voiceSamplePlansHooks) throw new Error("module hooks missing: run through scripts/voice-sample-plans-db.sh");
process.env.DATABASE_URL = url;
// MOCK key values, this process only: the route refuses to run without a key
// set (by NAME). Nothing can reach a provider: fetch and ws are blocked below.
process.env.OPENAI_API_KEY = "mock-openai";
process.env.GOOGLE_API_KEY = "mock-google";
process.env.XAI_API_KEY = "mock-xai";

// Nothing leaves the process.
let fetchCalls = 0;
globalThis.fetch = (async (input: string | URL | Request) => {
  fetchCalls++;
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;
const g = globalThis as { __campgateSession?: { user: { id: string } } | null; __wsAttempts?: number };

const ADMIN = "00000000-0000-4000-8000-00000000ad01";
const TENANT = "00000000-0000-4000-8000-00000000ad02";
type Key = { voiceId: string; style: string; language: string };
const keyOf = (k: Key) => `${k.voiceId}/${k.style}/${k.language}`;

async function main() {
  const { NextRequest } = await import("next/server");
  const { eq } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { appSettings, users } = await import("../../lib/db/schema");
  const { SETTING_KEYS } = await import("../../lib/settings");
  const { defaultEngineLanguages } = await import("../../lib/engine-languages");
  const { setEngineLanguages } = await import("../../lib/engine-languages-storage");
  const { recommendedVoices } = await import("../../lib/voice/catalogue");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { voiceChoiceOn } = await import("../../lib/voice/choice-load");
  const { sampleRenderDeps } = await import("../../lib/voice/samples-store");
  const generate = await import("../../app/api/admin/voice-samples/generate/route");
  const list = await import("../../app/api/voice/samples/route");
  const audio = await import("../../app/api/voice/samples/[voiceId]/[style]/[language]/route");

  // Fake renderers: record every key, return 4 bytes of mock PCM.
  const renderedOpenai: Key[] = [];
  const renderedEngine: Key[] = [];
  sampleRenderDeps.openai = async (opts) => {
    renderedOpenai.push({ voiceId: opts.voice, style: "?", language: "?" });
    return { pcm: Buffer.from([1, 2, 3, 4]), sampleRate: 24000 };
  };
  sampleRenderDeps.engine = async (k) => {
    renderedEngine.push(k);
    return { pcm: Buffer.from([5, 6, 7, 8]), sampleRate: 24000 };
  };

  await db.insert(users).values([
    { id: ADMIN, email: "admin@example.test", passwordHash: "x", role: "admin" },
    { id: TENANT, email: "tenant@example.test", passwordHash: "x", role: "user" },
  ]);
  const as = (id: string | null) => {
    g.__campgateSession = id ? { user: { id } } : null;
  };
  const setTable = async (patch: Record<string, Record<string, string[]>> | null) => {
    if (!patch) await db.delete(appSettings).where(eq(appSettings.key, SETTING_KEYS.ENGINE_LANGUAGES));
    else await setEngineLanguages({ ...defaultEngineLanguages(), ...patch });
  };
  const post = async (qs: string) => {
    const res = await generate.POST(new NextRequest(`http://localhost/api/admin/voice-samples/generate?${qs}`, { method: "POST" }));
    return { status: res.status, body: (await res.json()) as { generated: number; remaining: number; failed: unknown[]; error?: string } };
  };
  type Status = { keySet: boolean; env: string; ready: number; total: number; orphaned: number; unrenderable: string[] };
  const listed = async () => {
    const res = await list.GET(new Request("http://test.local/api/voice/samples"));
    assert.equal(res.status, 200);
    return (await res.json()) as { samples: Array<Key & { url: string }>; admin?: { engines: Record<string, Status> } };
  };
  const play = async (k: Key) => {
    const res = await audio.GET(new NextRequest(`http://localhost/api/voice/samples/${k.voiceId}/${k.style}/${k.language}`), { params: Promise.resolve(k) });
    return res.status;
  };

  // A tenant cannot generate.
  as(TENANT);
  assert.equal((await post("engine=gemini&limit=1")).status, 403);
  as(ADMIN);

  // 1. Gemini: 12 under the default table (no stored row), 18 when the stored table allows Hebrew.
  const [g0] = recommendedVoices("gemini");
  {
    const r = await post("engine=gemini&limit=1");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { generated: 1, failed: [], remaining: 11 }, "default table: Gemini plan = 12");
    assert.deepEqual(renderedEngine.map(keyOf), [`${g0.id}/warm/fr`]);
    await setTable({ gemini: { "*": ["fr", "en", "he"] } });
    const r2 = await post("engine=gemini&limit=1");
    assert.deepEqual(r2.body, { generated: 1, failed: [], remaining: 16 }, "Gemini speaks he: plan = 18 (2 stored)");
    assert.deepEqual(renderedEngine.map(keyOf).at(-1), `${g0.id}/warm/he`, "the stored table is the one read");
    await setTable(null);
    // Default table again: the Hebrew sample is outside the plan.
    const r3 = await post("engine=gemini&limit=12");
    assert.deepEqual(r3.body, { generated: 11, failed: [], remaining: 0 });
    assert.ok(!renderedEngine.slice(2).some((k) => k.language === "he"), "no Gemini + he rendered under the default table");
  }

  // 2. The orphan (Gemini + he, stored under the edited table): never served, counted, kept.
  const he: Key = { voiceId: g0.id, style: "warm", language: "he" };
  const fr: Key = { voiceId: g0.id, style: "warm", language: "fr" };
  for (const who of [ADMIN, TENANT]) {
    as(who);
    const l = await listed();
    assert.ok(!l.samples.some((s) => keyOf(s) === keyOf(he)), `${who}: the orphan is not listed`);
    assert.ok(l.samples.some((s) => keyOf(s) === keyOf(fr)), `${who}: an allowed sample is listed`);
    assert.equal(await play(he), 404, `${who}: the orphan is not played`);
    assert.equal(await play(fr), 200);
  }
  as(ADMIN);
  {
    const e = (await listed()).admin!.engines;
    assert.deepEqual({ ready: e.gemini.ready, total: e.gemini.total, orphaned: e.gemini.orphaned, unrenderable: e.gemini.unrenderable }, { ready: 12, total: 12, orphaned: 1, unrenderable: [] });
    assert.deepEqual([e.openai.total, e.xai.total], [72, 12], "default table: OpenAI 72, Grok 12");
    // The picker: no sampleUrl for the orphan; the French one is offered.
    const heChoice = await voiceChoiceOn(DEFAULT_VOICE, "gemini", "he", true);
    assert.ok(heChoice.options.length > 0 && heChoice.options.every((o) => !o.sampleUrl), "no option carries the orphan");
    const frChoice = await voiceChoiceOn(DEFAULT_VOICE, "gemini", "fr", true);
    assert.ok(frChoice.options.find((o) => o.id === g0.id)?.sampleUrl, "the French sample is offered");
    // Not deleted: the table allows the pair again → served again.
    await setTable({ gemini: { "*": ["fr", "en", "he"] } });
    assert.equal(await play(he), 200);
    assert.ok((await voiceChoiceOn(DEFAULT_VOICE, "gemini", "he", true)).options.find((o) => o.id === g0.id)?.sampleUrl);
    const e2 = (await listed()).admin!.engines;
    assert.deepEqual([e2.gemini.ready, e2.gemini.total, e2.gemini.orphaned], [13, 18, 0]);
    await setTable(null);
  }

  // 3. styles=warm (default engine): only warm; default = every style.
  {
    assert.equal((await post("styles=loud")).status, 400);
    assert.equal((await post("styles=")).status, 400);
    const r = await post("styles=warm&limit=12");
    assert.deepEqual(r.body, { generated: 12, failed: [], remaining: 6 }, "warm: 6 voices × fr/he/en = 18");
    const r2 = await post("styles=warm&limit=12");
    assert.deepEqual(r2.body, { generated: 6, failed: [], remaining: 0 });
    const warm = (await listed()).samples.filter((s) => !s.voiceId.startsWith("voice-"));
    assert.equal(warm.length, 18);
    assert.ok(warm.every((s) => s.style === "warm"), "styles=warm rendered only warm");
    const all = await post("limit=1");
    assert.deepEqual(all.body, { generated: 1, failed: [], remaining: 53 }, "no styles: every style (72 - 18 - 1)");
    assert.equal(renderedOpenai.length, 19);
  }

  // OpenAI loses Hebrew in the table: 48, its 6 warm Hebrew samples are orphans (kept).
  {
    await setTable({ openai: { "*": ["fr", "en"] } });
    const l = await listed();
    assert.ok(!l.samples.some((s) => !s.voiceId.startsWith("voice-") && s.language === "he"));
    assert.deepEqual([l.admin!.engines.openai.total, l.admin!.engines.openai.orphaned], [48, 6]);
    assert.equal(await play({ voiceId: "marin", style: "warm", language: "he" }), 404);
    await setTable(null);
    assert.equal(await play({ voiceId: "marin", style: "warm", language: "he" }), 200);
  }

  // 4. Grok: the table allows he, the TTS cannot → skipped and reported.
  {
    await setTable({ xai: { "*": ["fr", "en", "he"] } });
    const before = renderedEngine.length;
    const r = await post("engine=xai&limit=12");
    assert.deepEqual(r.body, { generated: 12, failed: [], remaining: 0 });
    assert.ok(!renderedEngine.slice(before).some((k) => k.language === "he"), "Grok + he never rendered");
    const x = (await listed()).admin!.engines.xai;
    assert.deepEqual([x.ready, x.total, x.orphaned, x.unrenderable], [12, 12, 0, ["he"]]);
    await setTable(null);
  }

  // 5. ZERO provider calls: only the fakes rendered.
  assert.equal(fetchCalls, 0, "no fetch");
  assert.equal(g.__wsAttempts ?? 0, 0, "no WebSocket");
  assert.equal(renderedEngine.length, 12 + 1 + 12, "Gemini 12 + its orphan + Grok 12, all fakes");

  console.log("ALL VOICE-SAMPLE-PLANS DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

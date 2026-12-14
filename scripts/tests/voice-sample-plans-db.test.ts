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
//      (sampleRenderDeps), fetch is blocked, `ws` is a counting double;
//   6. OpenAI samples are KEYED BY THE RENDER MODEL (the offered latest,
//      read): each render records it; a row on another model or NULL is
//      stale (admin `stale: true` + count, still played to everyone); reads
//      never render; the admin's generate run replaces a stale row; each
//      completed render records ONE usage event (the fake's tokens + the
//      model); a throwing / rejecting logger never fails a render; a newer
//      offered model (mock catalogue) makes every row stale and the next
//      render uses it.
// PROVOKED DB STATES (section 6, throwaway DB only): render_model set to
// NULL / an older mock id on a few rows by UPDATE, to stand for rows
// rendered before the column / on an older model.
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

  const { voiceSamples, events } = await import("../../lib/db/schema");
  const { latestOpenaiModel, mockLatestResolver, setOpenaiCatalogueForTests } = await import("../../lib/openai-latest-model");
  const { SAMPLE_RENDER_USAGE_EVENT } = await import("../../lib/voice/samples-store");
  const { connectorVoiceSamples } = await import("../../lib/voice/connector-voice-samples");

  // Fake renderers: record every key (and the model asked for), return 4 bytes of mock PCM.
  const renderedOpenai: Key[] = [];
  const openaiModels: string[] = [];
  const renderedEngine: Key[] = [];
  sampleRenderDeps.openai = async (opts) => {
    renderedOpenai.push({ voiceId: opts.voice, style: "?", language: "?" });
    openaiModels.push(opts.model);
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
  type Status = { keySet: boolean; env: string; ready: number; total: number; orphaned: number; unrenderable: string[]; stale: number };
  // #666: the list and the audio URLs name a voice by its SLUG. This suite reasons in store keys
  // (an OpenAI name, our id): the list is read back to them here, after checking every row (and
  // its URL) carries the slug; « play » requests the slug URL, as the screen does.
  const { sampleStoreKeyForSlug, slugForSampleKey } = await import("../../lib/voice/voice-slugs");
  const listed = async () => {
    const res = await list.GET(new Request("http://test.local/api/voice/samples"));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { samples: Array<Key & { url: string; stale?: boolean }>; admin?: { engines: Record<string, Status> } };
    for (const s of body.samples) {
      const key = sampleStoreKeyForSlug(s.voiceId);
      assert.ok(key, `listed by slug, never a store key: ${s.voiceId}`);
      assert.ok(s.url.startsWith(`/api/voice/samples/${s.voiceId}/`), `its URL names the slug: ${s.url}`);
    }
    return { ...body, samples: body.samples.map((s) => ({ ...s, voiceId: sampleStoreKeyForSlug(s.voiceId)! })) };
  };
  const play = async (k: Key) => {
    const slug = slugForSampleKey(k.voiceId)!;
    const res = await audio.GET(new NextRequest(`http://localhost/api/voice/samples/${slug}/${k.style}/${k.language}`), { params: Promise.resolve({ ...k, voiceId: slug }) });
    return res.status;
  };
  // COMPATIBILITY (one release, #666): an old URL naming the store key still plays.
  const playOld = async (k: Key) =>
    (await audio.GET(new NextRequest(`http://localhost/api/voice/samples/${k.voiceId}/${k.style}/${k.language}`), { params: Promise.resolve(k) })).status;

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
    assert.equal(await playOld(fr), 200, `${who}: the old URL (our id) still plays (one release, #666)`);
    assert.equal(await playOld(he), 404, `${who}: the old URL of the orphan: not played either`);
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

  // 6. Keyed by the render model; stale rows; reads never render; usage events.
  {
    as(ADMIN);
    const LATEST = latestOpenaiModel();
    const { and, eq: eq2, isNotNull, isNull, sql } = await import("drizzle-orm");
    const openaiRows = () => db.select().from(voiceSamples).where(sql`${voiceSamples.voiceId} NOT LIKE 'voice-%'`);
    const usageEvents = () => db.select().from(events).where(eq2(events.event, SAMPLE_RENDER_USAGE_EVENT));
    const at = (k: Key) => and(eq2(voiceSamples.voiceId, k.voiceId), eq2(voiceSamples.style, k.style), eq2(voiceSamples.language, k.language));

    // Every OpenAI render so far asked for the read latest and recorded it; Gemini / Grok rows record none.
    assert.equal(openaiModels.length, 19);
    assert.ok(openaiModels.every((m) => m === LATEST), "the fake was asked for the offered latest");
    const rows0 = await openaiRows();
    assert.equal(rows0.length, 19);
    assert.ok(rows0.every((r) => r.renderModel === LATEST), "each OpenAI row records its render model");
    assert.equal((await db.select().from(voiceSamples).where(and(sql`${voiceSamples.voiceId} LIKE 'voice-%'`, isNotNull(voiceSamples.renderModel)))).length, 0, "Gemini / Grok rows: no model");
    // One usage event per completed OpenAI render (the earlier fake reported no usage → null).
    const ev0 = await usageEvents();
    assert.equal(ev0.length, 19);
    assert.ok(ev0.every((e) => e.userId === null && e.source === "admin" && (e.metadata as { model?: string }).model === LATEST));
    assert.ok(ev0.every((e) => (e.metadata as { usage?: unknown }).usage === null));
    assert.equal((await listed()).admin!.engines.openai.stale, 0, "all fresh");

    // PROVOKED: one row on an unknown model (NULL), one on an older mock model.
    const marinFr: Key = { voiceId: "marin", style: "warm", language: "fr" };
    const cedarFr: Key = { voiceId: "cedar", style: "warm", language: "fr" };
    await db.update(voiceSamples).set({ renderModel: null }).where(at(marinFr));
    await db.update(voiceSamples).set({ renderModel: "gpt-realtime-mock-old" }).where(at(cedarFr));
    const urlBefore = (await listed()).samples.find((s) => keyOf(s) === keyOf(marinFr))!.url;

    // Reads never render: every renderer throws and counts.
    let renderCalls = 0;
    const saved = { ...sampleRenderDeps };
    sampleRenderDeps.openai = async () => {
      renderCalls++;
      throw new Error("test: a read rendered");
    };
    sampleRenderDeps.engine = async () => {
      renderCalls++;
      throw new Error("test: a read rendered");
    };
    {
      const a = await listed();
      assert.deepEqual(a.samples.filter((s) => s.stale).map(keyOf).sort(), [keyOf(cedarFr), keyOf(marinFr)].sort(), "admin: the two stale rows are marked");
      assert.equal(a.admin!.engines.openai.stale, 2);
      assert.equal(a.admin!.engines.openai.ready, 19, "still stored");
      as(TENANT);
      const t = await listed();
      assert.ok(t.samples.some((s) => keyOf(s) === keyOf(marinFr)), "tenant: a stale sample is still listed");
      assert.ok(t.samples.every((s) => !("stale" in s)), "tenant: no stale flag");
      assert.equal(await play(marinFr), 200, "tenant: a stale sample still plays");
      assert.equal(await playOld(marinFr), 200, "tenant: the old URL (the OpenAI name) still plays (one release, #666)");
      assert.equal(await play(cedarFr), 200);
      assert.ok((await voiceChoiceOn(DEFAULT_VOICE, "openai", "fr", false)).options.some((o) => o.sampleUrl), "picker: still offered");
      const urls = await connectorVoiceSamples("openai", recommendedVoices("openai").map((v) => v.id), ["fr"], false);
      assert.ok(Object.keys(urls).length > 0, "connector « Écouter »: still offered");
      as(ADMIN);
      assert.equal(await play(marinFr), 200);
      await voiceChoiceOn(DEFAULT_VOICE, "openai", "fr", true);
    }
    assert.equal(renderCalls, 0, "no read rendered anything");
    assert.equal((await db.select().from(voiceSamples).where(isNull(voiceSamples.renderModel))).filter((r) => !r.voiceId.startsWith("voice-")).length, 1, "the read left the stale row as is");

    // The admin's explicit run replaces stale rows; ONE usage event per render, the fake's tokens.
    const USAGE = { totalTokens: 310, inputTokens: 120, outputTokens: 190, input: { textTokens: 120, audioTokens: 0 }, output: { textTokens: 30, audioTokens: 160 } };
    const models: string[] = [];
    sampleRenderDeps.openai = async (opts) => {
      models.push(opts.model);
      return { pcm: Buffer.from([9, 9, 9, 9]), sampleRate: 24000, usage: USAGE };
    };
    sampleRenderDeps.engine = saved.engine;
    {
      const before = (await usageEvents()).length;
      const r = await post("styles=warm&limit=1");
      assert.deepEqual(r.body, { generated: 1, failed: [], remaining: 1 }, "2 stale warm rows: one replaced, one left");
      const evs = await usageEvents();
      assert.equal(evs.length, before + 1, "exactly one usage event for one render");
      const last = evs.find((e) => !ev0.some((x) => x.id === e.id))!;
      const meta = last.metadata as { model: string; usage: unknown; sample: string };
      assert.deepEqual(meta.usage, USAGE, "the fake's token counts");
      assert.equal(meta.model, LATEST);
      assert.ok([keyOf(marinFr), keyOf(cedarFr)].includes(meta.sample), "the sample key");
      assert.ok(!JSON.stringify(last).includes("Lis ceci") && !JSON.stringify(last).includes("mock-openai"), "no prompt text, no key");
    }
    // A throwing (then a rejecting) logger never fails the render.
    sampleRenderDeps.logUsage = () => {
      throw new Error("test: logger down");
    };
    {
      const r = await post("styles=warm&limit=1");
      assert.deepEqual(r.body, { generated: 1, failed: [], remaining: 0 }, "the render succeeded");
      assert.equal((await listed()).admin!.engines.openai.stale, 0, "both stale rows replaced");
      const row = (await db.select().from(voiceSamples).where(at(marinFr)))[0];
      assert.equal(row.renderModel, LATEST);
      assert.deepEqual([...row.audioPcm], [9, 9, 9, 9], "the audio was replaced");
      const urlAfter = (await listed()).samples.find((s) => keyOf(s) === keyOf(marinFr))!.url;
      assert.notEqual(urlAfter, urlBefore, "a replaced sample gets a new listed URL (cache)");
    }
    sampleRenderDeps.logUsage = async () => Promise.reject(new Error("test: logger rejects"));
    {
      await db.update(voiceSamples).set({ renderModel: null }).where(at(marinFr));
      const r = await post("styles=warm&limit=1");
      assert.deepEqual(r.body, { generated: 1, failed: [], remaining: 0 }, "a rejecting logger: the render succeeded");
    }
    sampleRenderDeps.logUsage = saved.logUsage;

    // A newer offered model (mock catalogue): every OpenAI row is stale, the next render uses it.
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver("gpt-realtime-mock-9"), alert: async () => undefined });
    try {
      assert.equal((await listed()).admin!.engines.openai.stale, 19, "every OpenAI row is on another model");
      assert.equal((await listed()).admin!.engines.gemini.stale, 0, "Gemini rows: never stale");
      const r = await post("styles=warm&limit=1");
      assert.equal(r.body.generated, 1);
      assert.equal(models.at(-1), "gpt-realtime-mock-9", "the render asked for the new model");
      assert.equal((await openaiRows()).filter((x) => x.renderModel === "gpt-realtime-mock-9").length, 1, "and recorded it");
      assert.equal((await listed()).admin!.engines.openai.stale, 18);
    } finally {
      restore();
    }
    sampleRenderDeps.openai = saved.openai;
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

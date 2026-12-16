// An ADMIN is never misled about the model an account runs (VP 2026-12-16):
// where the admin sees an account's OpenAI model and the STORED id is a
// retiring realtime id (lib/openai-retiring-models.ts), the screen shows BOTH
// « enregistré : <stored> · servi : <served> », the served value computed by
// the call's own servedOpenaiModel (lib/openai-latest-model.ts rule (d)).
//   1. the server view (lib/voice/store.ts voiceForViewer, admin): stored
//      'gpt-realtime' → model kept as stored + advanced.servedModel = the mock
//      latest; a non-listed explicit id → no servedModel (the same object); the
//      legacy default → null (« latest, default »), no servedModel; Gemini → none;
//   2. the TENANT view is byte-identical to today's (pinned from a314834b);
//   3. the admin picker (components/bricks/voice/reception-admin-fields.ts):
//      the engine select's custom option and the model select read the pair
//      (fr / en / he), the stored id stays selected; rendered by the module;
//      no pair for an explicit id or the default; no stale pair once another
//      model is picked; saving without touching the model sends no model;
//   4. the admin banner (app/admin/engine-override/engine-ui.ts
//      resolvedEngineLabel) and the server helper servedModelForRetiring.
// Mock data only; no DB, no network. Run with:
//   npx tsx scripts/tests/admin-model-stored-served.test.ts

import assert from "node:assert/strict";
import net from "node:net";

// NETWORK BLOCKED before any module is imported (standing rule): fetch and raw
// sockets throw AND are recorded; the suite FAILS on any attempt (checked at the end).
const netAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  netAttempts.push(`fetch ${String(input)}`);
  throw new Error("test: no network");
}) as typeof fetch;
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...a: unknown[]) {
  netAttempts.push(`socket ${JSON.stringify(a[0])}`);
  throw new Error("test: no network");
} as typeof realConnect;

const LATEST = "mock-latest-realtime";
const RETIRING = "gpt-realtime";
const EXPLICIT = "mock-explicit-model";

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// Today's tenant view of DEFAULT_VOICE (any model, any engine): generated on a314834b, pinned byte for byte.
const TENANT_TODAY =
  '{"version":1,"voiceId":"marin","style":"warm","pace":"normal","patience":3,"bargeIn":true,"keyTerms":[],"pronunciations":[],"noiseReduction":8,"languageLock":false,"advanced":{"speed":null,"languageHint":"auto","minInterruptionMs":500,"idleHangupSec":30,"maxDurationMin":30,"fillers":true,"speakingStyle":""}}';

async function suite() {
  console.log("admin: stored vs served model");
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const Module = (await import("node:module")).default;
  (Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  type Voice = typeof DEFAULT_VOICE;
  const { voiceForViewer } = await import("../../lib/voice/store");
  const { mockLatestResolver, setOpenaiCatalogueForTests } = await import("../../lib/openai-latest-model");
  const alerts: unknown[] = [];
  const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver(LATEST), alert: async (a) => void alerts.push(a) });

  const voice = (model: string | null, engine: Voice["engine"] = "auto"): Voice => ({ ...DEFAULT_VOICE, engine, advanced: { ...DEFAULT_VOICE.advanced, model } });
  const adv = (v: unknown) => (v as { advanced: Record<string, unknown> }).advanced;

  // ── 1. the server view ──────────────────────────────────────────────
  await test("1a admin, stored retiring id on OpenAI → model kept as stored + servedModel = the call's latest", () => {
    for (const engine of ["auto", "openai"] as const) {
      const a = adv(voiceForViewer(voice(RETIRING, engine), true));
      assert.equal(a.model, RETIRING, `${engine}: the stored id is shown as stored`);
      assert.equal(a.servedModel, LATEST, `${engine}: the served model rides next to it`);
    }
  });
  await test("1b admin, explicit non-listed id → no servedModel, the same object (today's bytes)", () => {
    const v = voice(EXPLICIT);
    const out = voiceForViewer(v, true);
    assert.equal(out, v);
    assert.ok(!("servedModel" in adv(out)));
  });
  await test("1c admin, the legacy default → null (« latest, default »), no servedModel", () => {
    for (const model of ["gpt-realtime-2", null]) {
      const a = adv(voiceForViewer(voice(model), true));
      assert.equal(a.model, null);
      assert.ok(!("servedModel" in a));
    }
  });
  await test("1d admin, a retiring id on Gemini / Grok → no servedModel (that call never runs the OpenAI model)", () => {
    for (const engine of ["gemini", "xai"] as const) assert.ok(!("servedModel" in adv(voiceForViewer(voice(RETIRING, engine), true))), engine);
  });

  // ── 2. the tenant view ──────────────────────────────────────────────
  await test("2 tenant view byte-identical to today's, whatever the stored model / engine", () => {
    for (const model of [RETIRING, "gpt-realtime-2", EXPLICIT, null])
      for (const engine of ["auto", "openai", "gemini"] as const) {
        const json = JSON.stringify(voiceForViewer(voice(model, engine), false));
        assert.equal(json, TENANT_TODAY, `${model} / ${engine}`);
        assert.doesNotMatch(json, /servedModel|gpt-realtime|mock-latest/);
      }
  });

  // ── 3. the admin picker (the described admin fields) ────────────────
  const { createReceptionAdminKit } = await import("../../components/bricks/voice/reception-admin-fields");
  const { CLIENT_DEFAULT_VOICE, mergeClientVoice } = await import("../../components/bricks/voice/voice-client");
  type ClientVoice = typeof CLIENT_DEFAULT_VOICE;
  const { voicePatch } = await import("../../components/bricks/voice/voice-ui");
  const { DescribedFields } = await import("../../components/voice-module/dev-fields/DescribedFields");
  const { receptionDraft } = await import("../../components/voice-module-adapters/reception");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const root = new URL("../../", import.meta.url).pathname;
  const messagesOf = (l: string) => JSON.parse(readFileSync(join(root, `messages/${l}.json`), "utf8")) as Record<string, Record<string, string>>;

  // The admin's served voice as the browser gets it (voiceForViewer, admin) for a stored model.
  const served = (model: string | null) => ({ ...CLIENT_DEFAULT_VOICE, ...(voiceForViewer(voice(model), true) as object), voiceId: "liat" }) as unknown as ClientVoice;
  const kitFetch = (async () => new Response("{}", { status: 404 })) as typeof fetch;
  const kitFor = (opened: ClientVoice, locale = "fr") =>
    createReceptionAdminKit({
      locale,
      messages: messagesOf(locale),
      asUserId: "u1",
      primaryLanguage: "fr",
      opened,
      fetchFn: kitFetch,
      loadCatalog: (on) => {
        on({ models: [{ id: "mock-model-a", provider: "openai", live: true }] as never, voicesByProvider: {}, source: "fallback" });
        return () => {};
      },
    });
  type Sel = { type: "select"; value: string; options: Array<{ value: string; label: string }> };
  const sel = (set: { fields: unknown[] }, id: string) => set.fields.find((f) => (f as { id: string }).id === id) as Sel;
  const settle = async () => {
    for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
  };

  await test("3a stored retiring id: both selects read « stored · served » (fr / en / he), the stored id stays selected, rendered", async () => {
    const want = { fr: `enregistré : ${RETIRING} · servi : ${LATEST}`, en: `stored: ${RETIRING} · served: ${LATEST}`, he: `שמור: ${RETIRING} · מוגש: ${LATEST}` };
    for (const [locale, pair] of Object.entries(want)) {
      const v = served(RETIRING);
      const kit = kitFor(v, locale);
      await settle();
      const set = kit.fields(v);
      const engine = sel(set, "engine");
      assert.equal(engine.value, "custom");
      assert.equal(engine.options.find((o) => o.value === "custom")?.label, pair, `${locale}: engine select`);
      const model = sel(set, "model");
      assert.equal(model.value, RETIRING, `${locale}: the stored id stays selected (never rewritten)`);
      assert.deepEqual(model.options.find((o) => o.value === RETIRING), { value: RETIRING, label: pair }, `${locale}: model select`);
      if (locale === "fr") {
        const html = renderToStaticMarkup(createElement(DescribedFields, { set, value: receptionDraft(v), onChange: () => {} }));
        assert.ok(html.includes(pair), "the rendered admin label shows both");
      }
      kit.dispose();
    }
  });
  await test("3b explicit non-listed id / the default → no pair, labels as today", async () => {
    const fr = messagesOf("fr").AdminEngine;
    const v = served(EXPLICIT);
    const kit = kitFor(v);
    await settle();
    const set = kit.fields(v);
    assert.equal(sel(set, "engine").options.find((o) => o.value === "custom")?.label, fr.optionCustom.replace("{model}", EXPLICIT));
    assert.deepEqual(sel(set, "model").options.map((o) => o.label), [messagesOf("fr").AdminVoiceProfile.none, "mock-model-a"]);
    kit.dispose();
    const d = served(null);
    const kd = kitFor(d);
    await settle();
    const sd = kd.fields(d);
    assert.equal(sel(sd, "engine").value, "openai-default");
    assert.ok(!JSON.stringify(sd).includes("servi :"));
    kd.dispose();
  });
  await test("3c another model picked since opening → no stale pair; saving without touching the model sends no model", async () => {
    const v = served(RETIRING);
    const kit = kitFor(v);
    await settle();
    const picked = mergeClientVoice(v, kit.patch("model", "mock-model-a", v)!);
    assert.ok(picked.ok);
    assert.ok(!JSON.stringify(kit.fields(picked.value)).includes("servi :"), "no stale « served » for a new pick");
    // Save without touching the model: only the edited field goes out (never model, never servedModel).
    const reasoning = (v.advanced as { openaiReasoning?: string }).openaiReasoning === "low" ? "high" : "low";
    const other = mergeClientVoice(v, kit.patch("openaiReasoning", reasoning, v)!);
    assert.ok(other.ok);
    const body = voicePatch(v, other.value);
    assert.ok(body && body.advanced, "the edit is sent");
    assert.ok(!("model" in (body!.advanced as object)) && !("servedModel" in (body!.advanced as object)), JSON.stringify(body));
    assert.equal(voicePatch(v, v), null, "nothing touched → nothing sent");
    kit.dispose();
  });

  // ── 4. the banner + the helper ──────────────────────────────────────
  const { resolvedEngineLabel, engineChoiceLabel, STORED_SERVED_FR } = await import("../../app/admin/engine-override/engine-ui");
  const { servedModelForRetiring } = await import("../../lib/openai-latest-model");
  await test("4a banner: storedModel → « OpenAI · enregistré : … · servi : … »; absent → today's label", () => {
    assert.equal(STORED_SERVED_FR, messagesOf("fr").AdminEngine.storedServed, "one wording (messages/fr.json)");
    assert.equal(resolvedEngineLabel({ engine: "openai", model: LATEST, storedModel: RETIRING }), `OpenAI · enregistré : ${RETIRING} · servi : ${LATEST}`);
    assert.equal(resolvedEngineLabel({ engine: "openai", model: EXPLICIT }), engineChoiceLabel("openai", EXPLICIT));
  });
  await test("4b servedModelForRetiring: the call's served model for a listed realtime id only", () => {
    assert.equal(servedModelForRetiring(RETIRING), LATEST);
    for (const id of [EXPLICIT, "gpt-realtime-2", null, undefined, "", "whisper-1"]) assert.equal(servedModelForRetiring(id), null, String(id));
  });

  restore();
  assert.deepEqual(alerts, [], "no alert raised");
}

suite()
  .then(() => {
    net.Socket.prototype.connect = realConnect;
    assert.deepEqual(netAttempts, [], `network attempted: ${netAttempts.join(", ")}`);
    console.log(`\nALL ${passed} ADMIN STORED/SERVED TESTS PASSED`);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

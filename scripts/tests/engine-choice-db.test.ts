// M3 (the developer picks the ENGINE of a vox agent) end to end, against a
// THROWAWAY Postgres: the real vox handler with the REAL database deps
// (lib/voice/connector-voice-deps.ts; only the session is the test's), the
// switch VOX_ENGINE_CHOICE flipped in process.env (its ONE reader is called
// per request), the stored connectors.voice_config and the REAL inbound
// payload (buildInboundConfig, what the worker is served).
//   A. switch OFF: every GET is today's shape (no engineChoice / byOption /
//      served); a body with engineOption → 400 invalid_body, nothing written;
//   B. switch ON: the GET = the OFF bytes + engineChoice + byOption only (the
//      OFF fields byte-identical); the payloads identical on / off; options,
//      their order and labels; explicit xai → fr / en only (no he), byOption
//      keys likewise; auto on a Grok account → fr / en / he, he served on the
//      OpenAI display; byOption.auto = the top-level byLanguage + served;
//   C. a save with engineOption xai + fr + a Grok voice on an OpenAI account
//      → stored xai + its model, the call on xai speaking that voice; then
//      "auto" → engine "auto", model null, the call follows the account;
//   D. an admin account-engine switch after the screen was read → 409
//      engine_changed + the fresh view, nothing written;
//   E. decision 6 (xai + he) → 409 language_unsupported_by_engine; decision 7
//      (no voice / an OpenAI-only voice on xai) → 400 invalid_profile;
//      nothing written;
//   F. the legacy row (admin-pinned xai + he): storedMismatch { he, the
//      OpenAI display }, the CALL CONFIG identical on / off (served on
//      OpenAI by the fallback), the row never rewritten by a read;
//   G. an unknown model (the account's OpenAI model "mock-model-x") → shown
//      raw, known false, ONE voice_contract_unknown_model event per day;
//   H. the allow-list: every vox body passes payloadHits for the engine
//      select and has words without it; a RECEPTION account's (admin) view
//      never carries the M3 fields and gives words = [].
// Provoked DB states (all in the throwaway database): rows inserted
// directly; a Hebrew agent pinned to Grok stored by SQL (F); the account's
// realtime_provider updated by SQL (D, the admin switch) and the account's
// OpenAI model set to a mock id (G); the save limiter's ledger cleared.
// Plain `npm test` skips it. Run it with:  bash scripts/engine-choice-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.com, +1555).

import assert from "node:assert/strict";

import type { WorkerPayload } from "./fixtures/connector-voice-engine/worker-oracle";

const url = process.env.ENGINE_CHOICE_DB_TEST_URL;
if (!url) {
  console.log("skip: engine choice DB part (no ENGINE_CHOICE_DB_TEST_URL — see scripts/engine-choice-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|EMAIL_FROM|TAMARAVOX|AGENT_WEBHOOK/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/engine-choice-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CLIENT_AGENT = "all";
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mockec";
delete process.env.VOX_ENGINE_CHOICE;

globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const O = id(0xa1); // vox, OpenAI account (NULL provider)
const G = id(0xa2); // vox, Grok account
const H = id(0xa3); // vox, Grok account, the legacy Hebrew pin
const M = id(0xa4); // vox, OpenAI account with an unknown model id
const R = id(0xa5); // reception account
const K = { o1: id(0x1001), o2: id(0x1002), g1: id(0x1003), h: id(0x1004), m: id(0x1005), r: id(0x1006) };
const e164 = (n: number) => `+1555${(8100000 + n).toString()}`;
const HOOK = "https://bot.example.com/hook";

type Display = { supplier: string; name: string; version: string; known: boolean; raw: string };
type Entry = { engineTag: string; voices: Array<{ id: string }>; equivalentOf: Record<string, string | null>; served?: Display };
type View = {
  profile: { voiceId: string; language?: { preferred: string } } | null;
  engineTag: string | null;
  ifMatch: string;
  display: { languages: Array<{ code: string }> };
  byLanguage: Record<string, Entry>;
  engineChoice?: {
    current: string;
    autoMeans: string;
    options: Array<{ key: string; group: string; languages: string[] } & Display>;
    storedMismatch: null | { language: string; served: Display };
  };
  byOption?: Record<string, { byLanguage: Record<string, Entry> }>;
};

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { sealSecret } = await import("../../lib/crypto/secret-box");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { choiceEngineDeps } = await import("../../lib/voice/choice-load");
  const { connectorVoiceDbDeps, voiceAccountSite } = await import("../../lib/voice/connector-voice-deps");
  const { getConnectorVoice, voxConnectorVoice, SAVE_LIMIT } = await import("../../lib/voice/connector-voice-save");
  const { optionKeyFor } = await import("../../lib/voice/engine-choice");
  const { resetUnknownModelMemo, UNKNOWN_MODEL_EVENT } = await import("../../lib/voice/unknown-model-event");
  const { catalogueIdFor, catalogueVoice } = await import("../../lib/voice/catalogue");
  const { workerSpeaks } = await import("./fixtures/connector-voice-engine/worker-oracle");
  const { DEFAULT_GROK_VOICE_MODEL } = await import("tamara-voice/catalogue");
  const { applyTenantVoiceEdit, parseVoiceV2, DEFAULT_VOICE_V2 } = await import("tamara-voice");
  const { ENGINE_DISPLAY_COMPONENT, payloadHits } = await import("../tenant-bundle-match.mjs");
  choiceEngineDeps.alert = async () => true;
  resetUnknownModelMemo();

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };

  // ── Seed (mock only) ─────────────────────────────────────────────────
  const tools = JSON.stringify({
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent: { enabled: false, url: "", mode: "lead", secret: null },
  });
  const sealed = sealSecret("mock-connector-secret");
  let numbers = 0;
  const user = async (uid: string, site: string, engine: "openai" | "xai") => {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@engine-choice.example.com`}, 'x', 'Mock', 'user', 'premium', 'active', true, ${site})`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config, realtime_provider)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'fr', ${tools}::jsonb, ${engine === "openai" ? null : engine})`);
  };
  const connector = async (cid: string, uid: string) => {
    const phone = e164(++numbers);
    const [{ id: pid }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${phone}) RETURNING id`);
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, secret, phone_number_id, enabled, voice_config)
      VALUES (${cid}, ${uid}, 'Mock bot', ${HOOK}, 'voice', ${sealed}, ${pid}, true, NULL)`);
    return phone;
  };
  await user(O, "vox", "openai");
  await user(G, "vox", "xai");
  await user(H, "vox", "xai");
  await user(M, "vox", "openai");
  await user(R, "reception", "openai");
  const phone = {
    o1: await connector(K.o1, O),
    o2: await connector(K.o2, O),
    g1: await connector(K.g1, G),
    h: await connector(K.h, H),
    m: await connector(K.m, M),
    r: await connector(K.r, R),
  };
  // PROVOKED DB STATE: the legacy Hebrew agent pinned to Grok (stored before the save refused such pins).
  const base = applyTenantVoiceEdit(DEFAULT_VOICE_V2, {});
  assert.ok(base.ok);
  const pinned = parseVoiceV2({ ...base.value, engine: "xai", language: { preferred: "he" } });
  assert.ok(pinned.ok);
  await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(pinned.value)}::jsonb WHERE id = ${K.h}`);
  // PROVOKED DB STATE: an OpenAI model id without a display row.
  await db.execute(sql`UPDATE agent_configs SET model = 'mock-model-x' WHERE user_id = ${M}`);

  // ── Helpers ──────────────────────────────────────────────────────────
  const setSwitch = (on: boolean) => {
    if (on) process.env.VOX_ENGINE_CHOICE = "on";
    else delete process.env.VOX_ENGINE_CHOICE;
  };
  let session = O;
  const deps = { ...connectorVoiceDbDeps, session: async () => ({ userId: session }), accountSite: voiceAccountSite };
  const bodies: string[] = [];
  const getText = async (uid: string, cid: string) => {
    session = uid;
    const r = await voxConnectorVoice(new Request("http://localhost/x"), "GET", cid, deps);
    assert.equal(r.status, 200, `GET ${cid}`);
    const t = await r.text();
    bodies.push(t);
    return t;
  };
  const view = async (uid: string, cid: string) => JSON.parse(await getText(uid, cid)) as View;
  const patch = async (uid: string, cid: string, body: unknown) => {
    session = uid;
    const r = await voxConnectorVoice(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(body) }), "PATCH", cid, deps);
    const t = await r.text();
    bodies.push(t);
    return { status: r.status, body: t ? (JSON.parse(t) as { error?: string; view?: View } & View) : null };
  };
  const stored = async (cid: string) => {
    const [{ v }] = await rows<{ v: string | null }>(sql`SELECT voice_config::text AS v FROM connectors WHERE id = ${cid}`);
    return v === null ? null : (JSON.parse(v) as { engine: string; voiceId: string; advanced: { model: string | null; voiceOverrides?: Record<string, string> }; language?: { preferred: string } });
  };
  const snapshot = async () => JSON.stringify(await rows(sql`SELECT id, voice_config::text AS v, updated_at::text AS u FROM connectors ORDER BY id`));
  const unlimit = () => db.execute(sql`DELETE FROM app_settings WHERE key = ${`rate_limit:${SAVE_LIMIT.bucket}`}`);
  const fx = { ...DRY_INBOUND_EFFECTS, alertAdmins: async () => true, urlCheck: { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] } };
  const payloadText = async (p: string) => {
    const res = await buildInboundConfig(new URLSearchParams({ phone: p }), fx);
    assert.equal(res.status, 200);
    return res.text();
  };
  const payload = async (p: string) => JSON.parse(await payloadText(p)) as WorkerPayload & { primaryLanguage: string };
  const strip = (t: string) => {
    const v = JSON.parse(t) as Record<string, unknown>;
    delete v.engineChoice;
    delete v.byOption;
    return JSON.stringify(v);
  };
  const sorted = (a: string[]) => [...a].sort();
  const OPENAI_KEY = optionKeyFor("openai", "gpt-realtime-2");
  const XAI_KEY = optionKeyFor("xai", DEFAULT_GROK_VOICE_MODEL);
  const ALL = [["o1", O, K.o1], ["o2", O, K.o2], ["g1", G, K.g1], ["h", H, K.h], ["m", M, K.m]] as const;

  // ── A. Switch OFF ──────────────────────────────────────────────────────
  setSwitch(false);
  const off: Record<string, string> = {};
  const offPayload: Record<string, string> = {};
  for (const [n, uid, cid] of ALL) {
    off[n] = await getText(uid, cid);
    offPayload[n] = await payloadText(phone[n]);
    const v = JSON.parse(off[n]) as View;
    assert.deepEqual(Object.keys(v).sort(), ["byLanguage", "display", "engineTag", "ifMatch", "profile"], `${n}: today's keys`);
    for (const e of Object.values(v.byLanguage)) assert.ok(!("served" in e), `${n}: no served while off`);
  }
  {
    const v = await view(O, K.o1);
    const before = await snapshot();
    const r = await patch(O, K.o1, { profile: {}, engineTag: v.engineTag, ifMatch: v.ifMatch, engineOption: "auto" });
    assert.deepEqual([r.status, r.body?.error], [400, "invalid_body"], "off: engineOption → 400 invalid_body");
    assert.equal(await snapshot(), before, "off: nothing written");
  }
  console.log("ok: A. switch off: today's view keys, no served, engineOption → 400 invalid_body");

  // ── B. Switch ON: additive only; options; languages; served ───────────
  setSwitch(true);
  const on: Record<string, View> = {};
  for (const [n, uid, cid] of ALL) {
    const t = await getText(uid, cid);
    assert.equal(strip(t), off[n], `${n}: the OFF fields are byte-identical with the switch on`);
    assert.equal(await payloadText(phone[n]), offPayload[n], `${n}: the call payload is identical on / off`);
    on[n] = JSON.parse(t) as View;
  }
  const g = on.g1;
  const ec = g.engineChoice!;
  assert.deepEqual(ec.options.map((o) => o.key), [OPENAI_KEY, XAI_KEY], "options: OFFERED_MODELS, openai then xai; gemini hidden");
  assert.deepEqual(Object.keys(g.byOption!), ["auto", OPENAI_KEY, XAI_KEY], "byOption: auto first");
  assert.deepEqual(
    ec.options.map(({ supplier, name, version, known, raw }) => ({ supplier, name, version, known, raw })),
    [
      { supplier: "OpenAI", name: "GPT Realtime", version: "2", known: true, raw: "gpt-realtime-2" },
      { supplier: "xAI", name: "Grok Voice", version: "3.0", known: true, raw: DEFAULT_GROK_VOICE_MODEL },
    ],
    "labels from the catalogue",
  );
  assert.notEqual(ec.options[0].group, ec.options[1].group, "one group per engine");
  assert.equal(ec.current, "auto", "a never-chosen agent follows the account");
  assert.equal(ec.autoMeans, XAI_KEY, "a Grok account: auto means xai (fr)");
  assert.equal(on.o1.engineChoice!.autoMeans, OPENAI_KEY, "an OpenAI account: auto means openai");
  assert.equal(ec.storedMismatch, null);
  const xaiOpt = ec.options.find((o) => o.key === XAI_KEY)!;
  assert.deepEqual(sorted(xaiOpt.languages), ["en", "fr"], "explicit xai: fr / en only, no fallback (no he)");
  assert.deepEqual(sorted(Object.keys(g.byOption![XAI_KEY].byLanguage)), ["en", "fr"], "explicit xai: byLanguage keys fr / en");
  assert.deepEqual(sorted(ec.options.find((o) => o.key === OPENAI_KEY)!.languages), ["en", "fr", "he"], "explicit openai: fr / en / he");
  assert.deepEqual(sorted(g.display.languages.map((l) => l.code)), ["en", "fr", "he"], "auto on a Grok account: fr / en / he (the fallback-widened list)");
  assert.deepEqual(sorted(Object.keys(g.byOption!.auto.byLanguage)), ["en", "fr", "he"], "byOption.auto: fr / en / he");
  assert.equal(g.byOption!.auto.byLanguage.fr.served!.supplier, "xAI", "auto, fr on a Grok account: xAI");
  assert.deepEqual(g.byOption!.auto.byLanguage.he.served, { supplier: "OpenAI", name: "GPT Realtime", version: "2", known: true, raw: "gpt-realtime-2" }, "auto, he on a Grok account: served on the OpenAI display");
  for (const [n] of ALL) {
    const v = on[n];
    if (v.engineChoice!.current !== "auto") continue;
    const auto = Object.fromEntries(Object.entries(v.byOption!.auto.byLanguage).map(([l, e]) => [l, (({ served: _s, ...rest }) => rest)(e)]));
    assert.deepEqual(auto, v.byLanguage, `${n}: byOption.auto.byLanguage = today's top-level byLanguage (+ served)`);
    for (const [l, e] of Object.entries(v.byOption!.auto.byLanguage)) assert.equal(e.engineTag, v.byLanguage[l].engineTag, `${n} ${l}: the same tag`);
  }
  // served = the same resolution as the call's tag: an xai tag ↔ the xAI display.
  for (const [k, o] of Object.entries(g.byOption!)) for (const [l, e] of Object.entries(o.byLanguage)) assert.ok(e.served && e.served.raw.length > 0, `${k} ${l}: served`);
  console.log("ok: B. switch on: OFF bytes + engineChoice / byOption only, payloads identical; options / order / labels; xai fr+en only; auto fr/en/he, he on OpenAI");

  // ── C. engineOption xai + fr + a Grok voice → xai; then auto ───────────
  let v = on.o1;
  const xFr = v.byOption![XAI_KEY].byLanguage.fr;
  const storedId = catalogueIdFor("openai", "marin")!;
  const grokPick = xFr.equivalentOf[storedId]!;
  assert.ok(grokPick && catalogueVoice(grokPick)!.engine === "xai", "the screen's pre-selection: the equivalent Grok voice");
  let r = await patch(O, K.o1, { profile: { voiceId: grokPick, language: { preferred: "fr" } }, engineTag: xFr.engineTag, ifMatch: v.ifMatch, engineOption: XAI_KEY });
  assert.equal(r.status, 200, `explicit xai saved (${JSON.stringify(r.body?.error)})`);
  let s = (await stored(K.o1))!;
  assert.deepEqual([s.engine, s.advanced.model], ["xai", DEFAULT_GROK_VOICE_MODEL], "stored: xai + its model");
  let p = await payload(phone.o1);
  assert.equal(p.realtimeProvider, "xai", "the call runs on xai");
  assert.deepEqual(workerSpeaks(p), { engine: "xai", voice: catalogueVoice(grokPick)!.name, branch: "override" }, "speaking the picked Grok voice");
  v = r.body as View;
  assert.equal(v.engineChoice!.current, XAI_KEY, "the 200 view: current = xai");
  assert.deepEqual(v, await view(O, K.o1), "200 = a fresh GET");
  // Back to "auto": follows the account (OpenAI).
  await unlimit();
  r = await patch(O, K.o1, { profile: {}, engineTag: v.byOption!.auto.byLanguage.fr.engineTag, ifMatch: v.ifMatch, engineOption: "auto" });
  assert.equal(r.status, 200, `auto saved (${JSON.stringify(r.body?.error)})`);
  s = (await stored(K.o1))!;
  assert.deepEqual([s.engine, s.advanced.model], ["auto", null], "stored: auto, model null (followingAccount's form)");
  p = await payload(phone.o1);
  assert.equal(p.realtimeProvider ?? "openai", "openai", "the call follows the account again");
  assert.equal((r.body as View).engineChoice!.current, "auto");
  console.log("ok: C. engineOption xai + fr + Grok voice → stored xai + model, call on xai with that voice; auto → follows the account");

  // ── D. An admin account-engine switch: the stale screen → 409 ──────────
  await unlimit();
  const screen = await view(O, K.o2);
  // PROVOKED: the admin switches the ACCOUNT to Grok after the screen was read.
  await db.execute(sql`UPDATE agent_configs SET realtime_provider = 'xai' WHERE user_id = ${O}`);
  let before = await snapshot();
  r = await patch(O, K.o2, { profile: { style: {} }, engineTag: screen.byOption!.auto.byLanguage.fr.engineTag, ifMatch: screen.ifMatch, engineOption: "auto" });
  assert.deepEqual([r.status, r.body?.error], [409, "engine_changed"], "a stale screen → engine_changed");
  assert.deepEqual(r.body!.view, await view(O, K.o2), "409 view = a fresh GET");
  assert.equal(r.body!.view!.engineChoice!.autoMeans, XAI_KEY, "auto now means xai");
  assert.equal(await snapshot(), before, "nothing written");
  await db.execute(sql`UPDATE agent_configs SET realtime_provider = NULL WHERE user_id = ${O}`);
  console.log("ok: D. admin account-engine switch → 409 engine_changed + fresh view, nothing written");

  // ── E. Decisions 6 and 7 ───────────────────────────────────────────────
  await unlimit();
  v = await view(O, K.o2);
  const xFr2 = v.byOption![XAI_KEY].byLanguage.fr;
  before = await snapshot();
  r = await patch(O, K.o2, { profile: { voiceId: xFr2.equivalentOf[storedId]!, language: { preferred: "he" } }, engineTag: xFr2.engineTag, ifMatch: v.ifMatch, engineOption: XAI_KEY });
  assert.deepEqual([r.status, r.body?.error], [409, "language_unsupported_by_engine"], "decision 6: xai + he → 409");
  assert.ok(r.body!.view && !JSON.stringify(r.body).includes('"engine"'), "the 409 carries the view, never an engine key");
  assert.equal(await snapshot(), before, "decision 6: nothing written");
  r = await patch(O, K.o2, { profile: { language: { preferred: "fr" } }, engineTag: xFr2.engineTag, ifMatch: v.ifMatch, engineOption: XAI_KEY });
  assert.deepEqual([r.status, r.body?.error], [400, "invalid_profile"], "decision 7: an engine change without a voice → 400");
  r = await patch(O, K.o2, { profile: { voiceId: catalogueIdFor("openai", "cedar")!, language: { preferred: "fr" } }, engineTag: xFr2.engineTag, ifMatch: v.ifMatch, engineOption: XAI_KEY });
  assert.deepEqual([r.status, r.body?.error], [400, "invalid_profile"], "decision 7: a voice not offered on xai → 400");
  r = await patch(O, K.o2, { profile: {}, engineTag: xFr2.engineTag, ifMatch: v.ifMatch, engineOption: "o000000000000" });
  assert.deepEqual([r.status, r.body?.error], [409, "engine_changed"], "an unknown option key → 409 engine_changed");
  assert.equal(await snapshot(), before, "decisions 6 / 7 / unknown key: nothing written");
  console.log("ok: E. decision 6 → 409 language_unsupported_by_engine; decision 7 → 400 invalid_profile; nothing written");

  // ── F. The legacy row: admin-pinned xai + he ───────────────────────────
  {
    const h = on.h;
    const rowBefore = JSON.stringify(await stored(K.h));
    assert.equal(h.engineChoice!.current, XAI_KEY, "an explicit (pinned) agent: current = xai");
    assert.deepEqual(h.engineChoice!.storedMismatch, { language: "he", served: { supplier: "OpenAI", name: "GPT Realtime", version: "2", known: true, raw: "gpt-realtime-2" } }, "storedMismatch: he + the OpenAI display (the fallback)");
    assert.equal(offPayload.h, await payloadText(phone.h), "the call config unchanged from today (switch on)");
    assert.equal(workerSpeaks(JSON.parse(offPayload.h) as WorkerPayload).engine, "openai", "still served on OpenAI by the safety fallback");
    assert.deepEqual(sorted(h.byOption![XAI_KEY].byLanguage ? Object.keys(h.byOption![XAI_KEY].byLanguage) : []), ["en", "fr"], "its own option: fr / en only");
    assert.equal(JSON.stringify(await stored(K.h)), rowBefore, "nothing rewritten by the reads");
    // The backstop: a language edit the pinned engine can't speak, without engineOption → 409.
    await unlimit();
    const before = await snapshot();
    const rr = await patch(H, K.h, { profile: { language: { preferred: "he" } }, engineTag: h.byLanguage.he.engineTag, ifMatch: h.ifMatch });
    assert.deepEqual([rr.status, rr.body?.error], [409, "language_unsupported_by_engine"], "the legacy row can't re-save he on xai");
    assert.equal(await snapshot(), before);
  }
  console.log("ok: F. legacy xai + he: storedMismatch { he, OpenAI display }, call config unchanged, nothing rewritten");

  // ── G. An unknown model: raw + one deduped warning ─────────────────────
  {
    const m = on.m;
    assert.deepEqual(m.byOption!.auto.byLanguage.fr.served, { supplier: "", name: "", version: "", known: false, raw: "mock-model-x" }, "unknown: raw id, known false");
    await view(M, K.m);
    await view(M, K.m);
    let n = 0;
    for (let i = 0; i < 40; i++) {
      [{ n }] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = ${UNKNOWN_MODEL_EVENT} AND metadata->>'model' = 'mock-model-x'`);
      if (n > 0) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    await new Promise((res) => setTimeout(res, 200));
    [{ n }] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = ${UNKNOWN_MODEL_EVENT} AND metadata->>'model' = 'mock-model-x'`);
    assert.equal(n, 1, "ONE warning for the model id today, however many reads");
    const [{ lvl, uid }] = await rows<{ lvl: string; uid: string | null }>(sql`SELECT level AS lvl, user_id AS uid FROM events WHERE event = ${UNKNOWN_MODEL_EVENT}`);
    assert.deepEqual([lvl, uid], ["warn", null], "a warn row, no account (admin-only by its name)");
  }
  console.log("ok: G. unknown model → raw + known false + exactly one voice_contract_unknown_model event");

  // ── H. The allow-list on every body; reception never gets the fields ──
  {
    for (const t of bodies) {
      const b = JSON.parse(t) as unknown;
      assert.deepEqual([...payloadHits(b, { component: ENGINE_DISPLAY_COMPONENT }).keys()], [], `allowed only in the listed fields: ${t.slice(0, 120)}`);
    }
    assert.ok(bodies.some((t) => payloadHits(JSON.parse(t)).size > 0), "without the engine select, the display words ARE hits");
    for (const t of Object.values(off)) assert.deepEqual([...payloadHits(JSON.parse(t)).keys()], [], "switch off: words = [] (no component)");
    // A reception account seen by an admin (the admin route passes the account's site).
    const site = await voiceAccountSite(R);
    assert.equal(site, "reception");
    const rr = await getConnectorVoice({ userId: R, connectorId: K.r, viewer: "admin", site }, connectorVoiceDbDeps);
    assert.equal(rr.status, 200);
    const rv = (await rr.json()) as View;
    assert.ok(!("engineChoice" in rv) && !("byOption" in rv), "reception: no M3 field");
    assert.deepEqual([...payloadHits(rv).keys()], [], "reception: words = []");
    // The same admin twin on a vox account: the fields are there.
    const gv = (await (await getConnectorVoice({ userId: G, connectorId: K.g1, viewer: "admin", site: await voiceAccountSite(G) }, connectorVoiceDbDeps)).json()) as View;
    assert.ok(gv.engineChoice && gv.byOption, "admin twin on vox: the M3 fields");
  }
  console.log("ok: H. allow-list: every vox body clean for the engine select only; reception: no M3 field, words = []");

  setSwitch(false);
  console.log("ALL ENGINE-CHOICE DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

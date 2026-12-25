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
//      never carries the M3 fields and gives words = [];
//   I. decision 5 (behind the switch): a product override (xai) on the
//      accounts' reception products; switch UNSET → every payload as today
//      (the explicit agent overridden too); switch SET → every agent with NO
//      explicit choice byte-identical, the explicit openai agent on openai;
//      a throw injected in the precedence → today's payload + ONE
//      voice_contract_precedence_failed event (deduped), through the real
//      buildInboundConfig;
//   J. the MIC: the real token handler (fake signer) mints the draft
//      engineOption; the real session config with that marker runs on xai
//      with the picked voice (an OpenAI account); draft "auto" → today's;
//      nothing written;
//   K. the ADMIN twin: options carry the admin picker's non-offered pairs
//      (read from the code: the admin-only OpenAI model; Gemini is offered since 0.6.1) with
//      adminOnly; an admin pins the admin-only OpenAI model on a v2 agent
//      (served as the call's model); the tenant then sees it as current,
//      adminOnly, can RE-SAVE it (option current or omitted: VP (c), the
//      v0.4.4 trap), can't pick it fresh on another agent nor another
//      admin-only pair; decision 6 holds for the admin.
// Provoked DB states (all in the throwaway database): rows inserted
// directly; a Hebrew agent pinned to Grok stored by SQL (F); the account's
// realtime_provider updated by SQL (D, the admin switch) and the account's
// OpenAI model set to a mock id (G); the save limiter's ledger cleared;
// I: the product catalogue's engine overrides written (setProductCatalogue)
// then cleared, and the precedence hook replaced by a throwing one.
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
// #666: the browser's view names every voice by its SLUG (voices, equivalentOf keys / values, profile.voiceId).
type Entry = { engineTag: string; voices: Array<{ slug: string; label: string }>; equivalentOf: Record<string, string | null>; served?: Display; controls: Array<{ key: string; speedKind?: string }>; paceBarely?: true; answerAtRisk?: true };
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
  const { catalogueIdFor, catalogueVoice: catalogueVoiceById } = await import("../../lib/voice/catalogue");
  const { catalogueIdOfSlug, voiceSlug } = await import("../../lib/voice/voice-label");
  // The browser sends and receives slugs (#666): the catalogue is read here by the slug's id.
  const idOf = (slug: string) => catalogueIdOfSlug(slug) ?? slug;
  const catalogueVoice = (slugOrId: string) => catalogueVoiceById(idOf(slugOrId));
  const { workerSpeaks } = await import("./fixtures/connector-voice-engine/worker-oracle");
  const { DEFAULT_GROK_VOICE_MODEL, MODEL_DISPLAY, offeredModels } = await import("tamara-voice/catalogue");
  const { REALTIME_PROVIDER_MODEL } = await import("../../lib/realtime-provider");
  const { adminEnginePairs, isOfferedPair } = await import("../../lib/voice/engine-choice");
  // Model ids are READ from the catalogue / the code, never typed (v0.4.4 moved the offered OpenAI model).
  const OAI = offeredModels("openai")[0];
  /**
   * The model an OpenAI-SERVED default call sends ("auto" on an OpenAI account with the column
   * default; the Hebrew fallback's model): the latest offered (VP 2026-12-08, lib/openai-latest-model.ts;
   * was REALTIME_PROVIDER_MODEL.openai = the legacy gpt-realtime-2).
   */
  const ACCT = (await import("../../lib/openai-latest-model")).latestOpenaiModel();
  const shown = (m: string) => ({ supplier: MODEL_DISPLAY[m].supplier, name: MODEL_DISPLAY[m].name, version: MODEL_DISPLAY[m].version, known: true, raw: m });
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
  /**
   * THE one normalizer of every payload this suite compares: a payload's
   * signed tokens carry `iat` (seconds), so two builds a second apart differ
   * there only. Any token-shaped string (base64url JSON "eyJ…" + one or two
   * more dot-separated parts: a JWT header.claims.signature, or the connector
   * route token claims.signature, lib/connectors/route-token.ts) → its decoded
   * JSON parts (header + claims) without iat / exp, the signature dropped.
   * Everything else is compared byte for byte.
   */
  const stableJwts = (t: string) =>
    t.replace(/eyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,2}/g, (token) => {
      const parts = token.split(".");
      const decoded = parts.slice(0, -1).map((part) => {
        const o = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
        delete o.iat;
        delete o.exp;
        return o;
      });
      return `token:${JSON.stringify(decoded).replace(/"/g, "'")}`;
    });
  // The normalizer's own proof: two route tokens a second apart → equal; other claims → different.
  {
    const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const a = `{"connectorRoute":"${enc({ v: 1, accountId: "a", iat: 1796630402 })}.sigA"}`;
    const b = `{"connectorRoute":"${enc({ v: 1, accountId: "a", iat: 1796630403 })}.sigB"}`;
    const c = `{"connectorRoute":"${enc({ v: 1, accountId: "b", iat: 1796630402 })}.sigA"}`;
    assert.equal(stableJwts(a), stableJwts(b), "a route token differing only in iat / signature → equal");
    assert.notEqual(stableJwts(a), stableJwts(c), "another account in the claims → different");
    const jwt = (iat: number) => `${enc({ alg: "HS256", typ: "JWT" })}.${enc({ sub: "x", iat, exp: iat + 60 })}.sig${iat}`;
    assert.equal(stableJwts(`"${jwt(1)}"`), stableJwts(`"${jwt(2)}"`), "a 3-part JWT differing only in iat / exp / signature → equal");
    assert.ok(JSON.parse(stableJwts(a)), "still valid JSON");
  }
  const payloadText = async (p: string) => {
    const res = await buildInboundConfig(new URLSearchParams({ phone: p }), fx);
    assert.equal(res.status, 200);
    return stableJwts(await res.text());
  };
  const payload = async (p: string) => JSON.parse(await payloadText(p)) as WorkerPayload & { primaryLanguage: string };
  const strip = (t: string) => {
    const v = JSON.parse(t) as Record<string, unknown>;
    delete v.engineChoice;
    delete v.byOption;
    return JSON.stringify(v);
  };
  const sorted = (a: string[]) => [...a].sort();
  const OPENAI_KEY = optionKeyFor("openai", OAI);
  const XAI_KEY = optionKeyFor("xai", DEFAULT_GROK_VOICE_MODEL);
  // Gemini is in the catalogue but withdrawn from NEW choices (engine-choice.ts PAUSED_ENGINES): section K2.
  const { offeredModels: offeredOf } = await import("tamara-voice/catalogue");
  const GEMINI_KEY = optionKeyFor("gemini", offeredOf("gemini")[0]);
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
    const onPayload = await payloadText(phone[n]);
    if (onPayload !== offPayload[n]) {
      // Diagnostics: the first differing region (never a provider value: mock data only).
      let i = 0;
      while (i < onPayload.length && onPayload[i] === offPayload[n][i]) i++;
      console.error(`DIFF ${n} at ${i}: off=…${offPayload[n].slice(Math.max(0, i - 80), i + 80)}… on=…${onPayload.slice(Math.max(0, i - 80), i + 80)}…`);
    }
    assert.equal(onPayload, offPayload[n], `${n}: the call payload is identical on / off`);
    on[n] = JSON.parse(t) as View;
  }
  const g = on.g1;
  const ec = g.engineChoice!;
  assert.deepEqual(ec.options.map((o) => o.key), [OPENAI_KEY, XAI_KEY], "options: openai, xai (gemini withdrawn from new choices)");
  assert.deepEqual(Object.keys(g.byOption!), ["auto", OPENAI_KEY, XAI_KEY], "byOption: auto first");
  assert.deepEqual(
    ec.options.map(({ supplier, name, version, known, raw }) => ({ supplier, name, version, known, raw })),
    [shown(OAI), shown(DEFAULT_GROK_VOICE_MODEL)],
    "labels from the catalogue",
  );
  assert.equal(new Set(ec.options.map((o) => o.group)).size, ec.options.length, "one group per engine");
  assert.equal(ec.current, "auto", "a never-chosen agent follows the account");
  assert.equal(ec.autoMeans, XAI_KEY, "a Grok account: auto means xai (fr)");
  assert.equal(on.o1.engineChoice!.autoMeans, optionKeyFor("openai", ACCT), "an OpenAI account: auto means the account's OpenAI model");
  assert.equal(ec.storedMismatch, null);
  const xaiOpt = ec.options.find((o) => o.key === XAI_KEY)!;
  assert.deepEqual(sorted(xaiOpt.languages), ["en", "fr"], "explicit xai: fr / en only, no fallback (no he)");
  assert.deepEqual(sorted(Object.keys(g.byOption![XAI_KEY].byLanguage)), ["en", "fr"], "explicit xai: byLanguage keys fr / en");
  assert.deepEqual(sorted(ec.options.find((o) => o.key === OPENAI_KEY)!.languages), ["en", "fr", "he"], "explicit openai: fr / en / he");
  assert.deepEqual(sorted(g.display.languages.map((l) => l.code)), ["en", "fr", "he"], "auto on a Grok account: fr / en / he (the fallback-widened list)");
  assert.deepEqual(sorted(Object.keys(g.byOption!.auto.byLanguage)), ["en", "fr", "he"], "byOption.auto: fr / en / he");
  assert.equal(g.byOption!.auto.byLanguage.fr.served!.supplier, "xAI", "auto, fr on a Grok account: xAI");
  assert.deepEqual(g.byOption!.auto.byLanguage.he.served, shown(ACCT), "auto, he on a Grok account: served on the OpenAI display (the fallback's model)");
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
  // The stored voice as the browser's view keys it: its slug (« liat »).
  const storedId = voiceSlug(catalogueIdFor("openai", "marin")!);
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
    assert.deepEqual(h.engineChoice!.storedMismatch, { language: "he", served: shown(ACCT) }, "storedMismatch: he + the OpenAI display (the fallback's model)");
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

  // ── J. The MIC tests the chosen engine before saving ───────────────────
  {
    const { handleVoiceTestSession } = await import("../../lib/live-test/voice-test");
    const { voiceTestDeps } = await import("../../lib/live-test/voice-test-deps");
    const { VOICE_TEST_PARAM } = await import("../../lib/live-test/voice-test-profile");
    setSwitch(true);
    await unlimit();
    const minted: Array<Record<string, unknown>> = [];
    const micDeps = {
      ...voiceTestDeps(),
      env: { VOX_MIC_TEST: "on" },
      session: async () => ({ userId: O, email: null }),
      configured: () => true,
      consume: async () => ({ ok: true as const }),
      mint: async (input: { profile: Record<string, unknown> }) => {
        minted.push(input.profile);
        return { url: "wss://mock.example.com", token: "mock", roomName: "mock-room", identity: "mock" };
      },
    };
    const micReq = (profile: unknown) => new Request("http://localhost/api/vox/mic-session", { method: "POST", body: JSON.stringify({ connectorId: K.o2, profile }) });
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
    const session = async (marker: unknown) => {
      const res = await buildInboundConfig(new URLSearchParams({ userId: O, [VOICE_TEST_PARAM]: b64(marker) }), fx);
      assert.equal(res.status, 200);
      return JSON.parse(stableJwts(await res.text())) as WorkerPayload & { primaryLanguage: string };
    };
    const v = await view(O, K.o2);
    const pick = v.byOption![XAI_KEY].byLanguage.fr.equivalentOf[storedId]!;
    const rowBefore = JSON.stringify(await stored(K.o2));
    const res = await handleVoiceTestSession(micReq({ voiceId: pick, language: { preferred: "fr" }, engineOption: XAI_KEY }), micDeps as never);
    assert.equal(res.status, 200, `mic token (${await res.clone().text()})`);
    // The mic route maps the slug to our id (#666): the marker carries our id.
    assert.deepEqual(minted.pop(), { voiceId: idOf(pick), language: { preferred: "fr" }, engineOption: XAI_KEY }, "the marker: the draft option, never engine / model");
    const ms = await session({ connectorId: K.o2, profile: { voiceId: idOf(pick), language: { preferred: "fr" }, engineOption: XAI_KEY } });
    assert.deepEqual([workerSpeaks(ms).engine, workerSpeaks(ms).voice], ["xai", catalogueVoice(pick)!.name], "the mic session runs on xai with that voice");
    // Draft "auto" → today's (an auto agent on an OpenAI account).
    const today = await session({ connectorId: K.o2, profile: { language: { preferred: "fr" } } });
    const auto = await session({ connectorId: K.o2, profile: { language: { preferred: "fr" }, engineOption: "auto" } });
    assert.deepEqual(auto, today, "draft auto = today's session config");
    assert.equal(workerSpeaks(auto).engine, "openai");
    // GPT-Live, withdrawn from new choices (engine-choice.ts PAUSED_ENGINES): as the DRAFT of an agent saved on "auto",
    // no token. An agent that STORES it: the token, then the session, run on it (fr / en), never in Hebrew, never with
    // the switch off. The real token route and the real session config.
    {
      const { GPT_LIVE_PAIR } = await import("../../lib/voice/engine-choice");
      const GL = optionKeyFor(GPT_LIVE_PAIR.engine, GPT_LIVE_PAIR.model);
      const prev = process.env.GPT_LIVE_SERVED;
      const [{ voice_config: raw }] = await rows<{ voice_config: unknown }>(sql`SELECT voice_config FROM connectors WHERE id = ${K.o2}`);
      try {
        process.env.GPT_LIVE_SERVED = "on";
        const newTok = await handleVoiceTestSession(micReq({ voiceId: storedId, language: { preferred: "fr" }, engineOption: GL }), micDeps as never);
        assert.deepEqual([newTok.status, minted.length], [409, 0], `not stored: GPT-Live is no draft choice, no token (${await newTok.clone().text()})`);
        await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify({ ...base.value, engine: "openai_live", language: { preferred: "fr" }, advanced: { ...base.value.advanced, model: GPT_LIVE_PAIR.model } })}::jsonb WHERE id = ${K.o2}`);
        const glPick = (await view(O, K.o2)).byOption![GL].byLanguage.fr.equivalentOf[storedId] ?? storedId;
        // Nothing about the engine edited (the page sends no engineOption then): still on GPT-Live.
        const plainTok = await handleVoiceTestSession(micReq({ voiceId: glPick, language: { preferred: "fr" } }), micDeps as never);
        assert.equal(plainTok.status, 200, `stored GPT-Live, no engine draft: a token (${await plainTok.clone().text()})`);
        assert.equal((await session({ connectorId: K.o2, profile: minted.pop() })).realtimeProvider, "openai_live", "…and the test runs on GPT-Live");
        for (const lang of ["fr", "en"]) {
          const tok = await handleVoiceTestSession(micReq({ voiceId: glPick, language: { preferred: lang }, engineOption: GL }), micDeps as never);
          assert.equal(tok.status, 200, `GPT-Live draft ${lang}: a token (${await tok.clone().text()})`);
          assert.equal(((await tok.json()) as { maxSeconds: number }).maxSeconds, 120, "the same 120 s cap");
          const s = await session({ connectorId: K.o2, profile: minted.pop() });
          assert.equal(s.realtimeProvider, "openai_live", `GPT-Live draft ${lang}: the test runs on GPT-Live`);
          assert.match(String((s as { model?: string }).model), /^gpt-realtime/, "…with an OpenAI model for the worker's fallback");
        }
        const heTok = await handleVoiceTestSession(micReq({ voiceId: glPick, language: { preferred: "he" }, engineOption: GL }), micDeps as never);
        assert.equal(heTok.status, 400, "GPT-Live + a Hebrew draft: refused, as the save refuses it");
        delete process.env.GPT_LIVE_SERVED;
        const offTok = await handleVoiceTestSession(micReq({ voiceId: glPick, language: { preferred: "fr" }, engineOption: GL }), micDeps as never);
        assert.deepEqual([offTok.status, minted.length], [409, 0], `switch off: the option does not exist, no token (${await offTok.clone().text()})`);
        const offS = await session({ connectorId: K.o2, profile: { voiceId: idOf(glPick), language: { preferred: "fr" }, engineOption: GL } });
        assert.equal(offS.realtimeProvider ?? "openai", "openai", "switched off between the token and the session → OpenAI");
      } finally {
        await db.execute(raw === null ? sql`UPDATE connectors SET voice_config = NULL WHERE id = ${K.o2}` : sql`UPDATE connectors SET voice_config = ${JSON.stringify(raw)}::jsonb WHERE id = ${K.o2}`);
        if (prev === undefined) delete process.env.GPT_LIVE_SERVED;
        else process.env.GPT_LIVE_SERVED = prev;
      }
    }
    // Decision 6 in the mic: xai + he → 400 invalid_profile, no token.
    const refused = await handleVoiceTestSession(micReq({ voiceId: pick, language: { preferred: "he" }, engineOption: XAI_KEY }), micDeps as never);
    assert.equal(refused.status, 400);
    // Switch off: the option key is refused like any unknown key.
    setSwitch(false);
    const off = await handleVoiceTestSession(micReq({ voiceId: pick, language: { preferred: "fr" }, engineOption: XAI_KEY }), micDeps as never);
    assert.equal(off.status, 400, "switch off: engineOption in the mic profile → 400");
    setSwitch(true);
    assert.equal(JSON.stringify(await stored(K.o2)), rowBefore, "a mic test writes nothing");
  }
  console.log("ok: J. the mic: draft xai + fr → minted option, session on xai with that voice; draft auto = today's; he refused; off → 400");

  // ── K. The ADMIN twin: admin pairs, adminOnly, pin a v2 agent ──────────
  {
    const { saveConnectorVoice } = await import("../../lib/voice/connector-voice-save");
    setSwitch(true);
    await unlimit();
    const site = await voiceAccountSite(O);
    const aGet = async () => JSON.parse(await (await getConnectorVoice({ userId: O, connectorId: K.o2, viewer: "admin", site }, connectorVoiceDbDeps)).text()) as View;
    const aPatch = async (body: unknown) => {
      const r = await saveConnectorVoice(new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(body) }), { userId: O, connectorId: K.o2, viewer: "admin", site }, connectorVoiceDbDeps);
      const t = await r.text();
      bodies.push(t);
      return { status: r.status, body: JSON.parse(t) as View & { error?: string; view?: View } };
    };
    // Make K.o2 a v2 agent first (a tenant save), then the admin pins it.
    let tv = await view(O, K.o2);
    assert.equal((await patch(O, K.o2, { profile: { style: { speed: 3 } }, engineTag: tv.engineTag, ifMatch: tv.ifMatch })).status, 200);
    assert.equal((await stored(K.o2))!.engine, "auto");
    let av = await aGet();
    // The admin-only OpenAI pair (an admin picker model not offered) and Gemini. Since VP 2026-12-08
    // (gpt-realtime-2 left the admin pickers; OpenAI's default = the latest offered) the admin picker
    // has NO non-offered OpenAI model: the stored non-offered OpenAI pin (the v0.4.4 trap) is then
    // PROVOKED by SQL below (an agent stored on gpt-realtime-mini, as the admin raw model select can).
    const adminOpenaiPin = adminEnginePairs().find((p) => p.engine === "openai" && !isOfferedPair(p));
    const PIN = adminOpenaiPin?.model ?? "gpt-realtime-mini";
    const K21 = optionKeyFor("openai", PIN);
    const KGEM = optionKeyFor("gemini", REALTIME_PROVIDER_MODEL.gemini);
    const expected = [
      ...[[OPENAI_KEY, false], [XAI_KEY, false], [GEMINI_KEY, false]],
      ...adminEnginePairs().filter((p) => !isOfferedPair(p)).map((p) => [optionKeyFor(p.engine, p.model), true]),
    ];
    assert.deepEqual(av.engineChoice!.options.map((o) => [o.key, (o as { adminOnly?: boolean }).adminOnly ?? false]), expected, "admin: the offered pairs + the admin picker's, adminOnly");
    assert.ok(expected.some(([k]) => k === KGEM), "admin: Gemini still listed, not adminOnly");
    if (adminOpenaiPin) assert.ok(expected.some(([k]) => k === K21));
    else assert.ok(!expected.some(([k]) => k === K21), "no admin-only OpenAI pair in the admin picker (VP 2026-12-08)");
    assert.deepEqual(tv.engineChoice!.options.map((o) => o.key), [OPENAI_KEY, XAI_KEY], "tenant: the offered pairs only");
    let r: Awaited<ReturnType<typeof aPatch>>;
    if (adminOpenaiPin) {
      const e21 = av.byOption![K21].byLanguage.fr;
      r = await aPatch({ profile: { voiceId: e21.equivalentOf[storedId] ?? storedId, language: { preferred: "fr" } }, engineTag: e21.engineTag, ifMatch: av.ifMatch, engineOption: K21 });
      assert.equal(r.status, 200, `admin pins the admin-only OpenAI model on a v2 agent (${r.body.error})`);
    } else {
      // PROVOKED DB STATE: the v2 agent stored on OpenAI + the non-offered PIN, language fr.
      const cur = (await stored(K.o2))!;
      const pinned = { ...cur, engine: "openai", language: { preferred: "fr" }, advanced: { ...cur.advanced, model: PIN } };
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(pinned)}::jsonb WHERE id = ${K.o2}`);
    }
    const pinnedRow = (await stored(K.o2))!;
    assert.deepEqual([pinnedRow.engine, pinnedRow.advanced.model], ["openai", PIN], "stored: openai + the pin");
    const pp = (await payload(phone.o2)) as WorkerPayload & { model?: string };
    assert.deepEqual([pp.realtimeProvider ?? "openai", pp.model], ["openai", PIN], "the call sends the pinned model");
    // The tenant: current = that pair, adminOnly; a re-save keeps it; another admin-only pair is refused.
    await unlimit();
    tv = await view(O, K.o2);
    assert.equal(tv.engineChoice!.current, K21);
    assert.equal((tv.engineChoice!.options.find((o) => o.key === K21) as { adminOnly?: boolean }).adminOnly, true, "tenant: the pin listed, adminOnly");
    let tr = await patch(O, K.o2, { profile: { style: { speed: 1 } }, engineTag: tv.byOption![K21].byLanguage.fr.engineTag, ifMatch: tv.ifMatch, engineOption: K21 });
    assert.equal(tr.status, 200, `tenant re-saves on the pin (${tr.body?.error})`);
    assert.equal((await stored(K.o2))!.advanced.model, PIN, "the pin kept (VP (c): a tenant re-save on a stored, no-longer-offered model is ACCEPTED)");
    // The same re-save with engineOption OMITTED: accepted, the pin kept.
    await unlimit();
    tv = await view(O, K.o2);
    tr = await patch(O, K.o2, { profile: { style: { speed: 3 } }, engineTag: tv.engineTag, ifMatch: tv.ifMatch });
    assert.equal(tr.status, 200, `tenant re-save, option omitted (${tr.body?.error})`);
    assert.equal((await stored(K.o2))!.advanced.model, PIN);
    // Picking the pin FRESH on another agent (a tenant): not in its list → 409 engine_changed, nothing written.
    {
      const fv = await view(O, K.o1);
      assert.ok(!fv.engineChoice!.options.some((o) => o.key === K21), "a never-pinned agent: the admin-only pair is not offered");
      const b0 = await snapshot();
      const fr = await patch(O, K.o1, { profile: { voiceId: storedId }, engineTag: fv.engineTag, ifMatch: fv.ifMatch, engineOption: K21 });
      assert.deepEqual([fr.status, fr.body?.error], [409, "engine_changed"], "a tenant picking the pin fresh → 409");
      assert.equal(await snapshot(), b0);
    }
    tv = await view(O, K.o2);
    const before = await snapshot();
    // A pair OUTSIDE the offered set (Gemini was the example until 0.6.1 offered it): a model no picker offers.
    const KNOT = optionKeyFor("gemini", "gemini-not-offered-mock");
    assert.ok(!tv.engineChoice!.options.some((o) => o.key === KNOT), "presence: that key is not offered");
    tr = await patch(O, K.o2, { profile: {}, engineTag: tv.engineTag, ifMatch: tv.ifMatch, engineOption: KNOT });
    assert.deepEqual([tr.status, tr.body?.error], [409, "engine_changed"], "tenant: a pair outside the offered set → refused");
    // Decision 6 for the admin too.
    av = await aGet();
    r = await aPatch({ profile: { voiceId: av.byOption![XAI_KEY].byLanguage.fr.equivalentOf[storedId]!, language: { preferred: "he" } }, engineTag: av.byOption![XAI_KEY].byLanguage.fr.engineTag, ifMatch: av.ifMatch, engineOption: XAI_KEY });
    assert.deepEqual([r.status, r.body.error], [409, "language_unsupported_by_engine"]);
    assert.ok(r.body.view, "the 409 carries view");
    assert.equal(await snapshot(), before, "refusals: nothing written");
  }
  console.log("ok: K. admin twin: admin pairs adminOnly; a non-offered OpenAI pin (admin-pinned, else provoked by SQL) on a v2 agent and served; tenant sees it adminOnly, keeps it, can't pick another admin pair; decision 6");

  // ── K2. Gemini, withdrawn from NEW choices: refused for another agent, kept by the agent that stores it ──
  {
    await unlimit();
    const [{ voice_config: raw }] = (await db.execute(sql`SELECT voice_config FROM connectors WHERE id = ${K.o2}`)) as unknown as { voice_config: unknown }[];
    let v = await view(O, K.o2);
    assert.ok(!v.engineChoice!.options.some((o) => o.key === GEMINI_KEY), "another engine stored: Gemini is not listed");
    const b0 = await snapshot();
    let r = await patch(O, K.o2, { profile: { voiceId: storedId, language: { preferred: "fr" } }, engineTag: v.engineTag, ifMatch: v.ifMatch, engineOption: GEMINI_KEY });
    assert.deepEqual([r.status, r.body?.error], [409, "engine_changed"], "a page opened before: the save naming Gemini is refused");
    assert.equal(await snapshot(), b0, "refused: nothing written");
    const cur = (await stored(K.o2))!;
    await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify({ ...cur, engine: "gemini", language: { preferred: "fr" }, advanced: { ...cur.advanced, model: null } })}::jsonb WHERE id = ${K.o2}`);
    v = await view(O, K.o2);
    const own = v.engineChoice!.options.find((o) => o.key === GEMINI_KEY) as { adminOnly?: boolean } | undefined;
    assert.equal(v.engineChoice!.current, GEMINI_KEY, "an agent already on Gemini: shown as current");
    assert.ok(own && own.adminOnly === undefined, "listed, without the admin flag");
    assert.equal(((await payload(phone.o2)) as WorkerPayload).realtimeProvider, "gemini", "its calls are unchanged");
    r = await patch(O, K.o2, { profile: { language: { preferred: "en" } }, engineTag: v.byOption![GEMINI_KEY].byLanguage.en.engineTag, ifMatch: v.ifMatch });
    assert.equal(r.status, 200, `it still saves its other settings (${r.body?.error})`);
    assert.equal((await stored(K.o2))!.engine, "gemini", "and stays on Gemini");
    await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(raw)}::jsonb WHERE id = ${K.o2}`);
    await unlimit();
  }
  console.log("ok: K2. Gemini: refused as a new choice, kept by the agent that stores it (same calls, saves accepted)");

  // ── L. GPT-Live (tamara-voice « openai_live »): exists ONLY while GPT_LIVE_SERVED is on, and is then withdrawn from
  // NEW choices (engine-choice.ts PAUSED_ENGINES): refused for another agent, kept by the agent that stores it, pickable by an admin ──
  {
    const { GPT_LIVE_PAIR } = await import("../../lib/voice/engine-choice");
    const GL_KEY = optionKeyFor(GPT_LIVE_PAIR.engine, GPT_LIVE_PAIR.model);
    const prevServed = process.env.GPT_LIVE_SERVED;
    try {
      // OFF (unset, prod's default): not an option anywhere; a save naming its key → refused, nothing written.
      delete process.env.GPT_LIVE_SERVED;
      await unlimit();
      let gv = await view(O, K.o1);
      assert.ok(!gv.engineChoice!.options.some((o) => o.key === GL_KEY), "off: GPT-Live is not an option");
      assert.ok(!(GL_KEY in gv.byOption!), "off: no GPT-Live byOption entry");
      const before = await snapshot();
      let gr = await patch(O, K.o1, { profile: { voiceId: storedId, language: { preferred: "fr" } }, engineTag: gv.engineTag, ifMatch: gv.ifMatch, engineOption: GL_KEY });
      assert.deepEqual([gr.status, gr.body?.error], [409, "engine_changed"], "off: a save naming GPT-Live → refused");
      assert.equal(await snapshot(), before, "off: nothing written");
      // ON, an agent that does not store it: not listed to its owner; a page opened before → refused, nothing written.
      process.env.GPT_LIVE_SERVED = "on";
      gv = await view(O, K.o1);
      assert.ok(gv.engineChoice!.current !== GL_KEY && !gv.engineChoice!.options.some((o) => o.key === GL_KEY), "on: GPT-Live is not a new choice");
      gr = await patch(O, K.o1, { profile: { voiceId: storedId, language: { preferred: "fr" } }, engineTag: gv.byOption![OPENAI_KEY].byLanguage.fr.engineTag, ifMatch: gv.ifMatch, engineOption: GL_KEY });
      assert.deepEqual([gr.status, gr.body?.error], [409, "engine_changed"], "on: a page opened before, the save naming GPT-Live is refused");
      assert.equal(await snapshot(), before, "on: refused, nothing written");
      // ON, an ADMIN on that agent: listed, fr / en ONLY (tamara-voice gptLiveLanguages, never Hebrew), OpenAI's voices; a save stores it.
      const { saveConnectorVoice } = await import("../../lib/voice/connector-voice-save");
      const admin = { userId: O, connectorId: K.o1, viewer: "admin" as const, site: await voiceAccountSite(O) };
      gv = JSON.parse(await (await getConnectorVoice(admin, connectorVoiceDbDeps)).text()) as View;
      const opt = gv.engineChoice!.options.find((o) => o.key === GL_KEY);
      assert.ok(opt, "on: an admin keeps GPT-Live");
      assert.equal((opt as { adminOnly?: boolean }).adminOnly ?? false, false, "on: not adminOnly");
      assert.deepEqual([opt!.supplier, opt!.name, opt!.version], ["OpenAI", "GPT-Live", "1.1"], "on: its display from the catalogue");
      assert.deepEqual(sorted(opt!.languages.map((l) => (typeof l === "string" ? l : (l as { code: string }).code))), ["en", "fr"], "on: fr / en only");
      assert.deepEqual(sorted(Object.keys(gv.byOption![GL_KEY].byLanguage)), ["en", "fr"], "on: byLanguage fr / en, NEVER he");
      // Presence: the account's OpenAI option DOES list Hebrew, so the « never he » above is GPT-Live's own rule.
      assert.ok(Object.keys(gv.byOption![OPENAI_KEY].byLanguage).includes("he"), "presence: OpenAI's option lists he");
      const glFr = gv.byOption![GL_KEY].byLanguage.fr;
      // Said BEFORE the save: no speed setting, and the pace barely moves this voice; OpenAI's own option says neither.
      const paceOf = (e: typeof glFr) => [e.controls.find((c) => c.key === "speed")?.speedKind, e.paceBarely ?? false, e.answerAtRisk ?? false];
      assert.deepEqual(paceOf(glFr), ["asked", true, false], "on: GPT-Live's option says how it takes the pace");
      assert.deepEqual(paceOf(gv.byOption![OPENAI_KEY].byLanguage.fr), ["exact", false, false], "presence: OpenAI's option does not");
      const pick = glFr.equivalentOf[storedId] ?? storedId;
      const saved = await saveConnectorVoice(
        new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ profile: { voiceId: pick, language: { preferred: "fr" } }, engineTag: glFr.engineTag, ifMatch: gv.ifMatch, engineOption: GL_KEY }) }),
        admin,
        connectorVoiceDbDeps,
      );
      assert.equal(saved.status, 200, `on: an admin saves GPT-Live (${await saved.clone().text()})`);
      const st = (await stored(K.o1))!;
      assert.deepEqual([st.engine, st.advanced.model], ["openai_live", GPT_LIVE_PAIR.model], "on: stored openai_live + its model");
      assert.equal(((await saved.json()) as View).engineChoice!.current, GL_KEY, "on: the 200 view: current = GPT-Live");
      // The OWNER of an agent that stores it: current, no admin flag, its other settings save, and it stays.
      gv = await view(O, K.o1);
      const own = gv.engineChoice!.options.find((o) => o.key === GL_KEY) as { adminOnly?: boolean } | undefined;
      assert.equal(gv.engineChoice!.current, GL_KEY, "on, stored: shown as current");
      assert.ok(own && own.adminOnly === undefined, "on, stored: listed, without the admin flag");
      gr = await patch(O, K.o1, { profile: { style: { speed: 4 } }, engineTag: gv.engineTag, ifMatch: gv.ifMatch });
      assert.equal(gr.status, 200, `on, stored: its other settings save (${JSON.stringify(gr.body?.error)})`);
      assert.equal((await stored(K.o1))!.engine, "openai_live", "on, stored: it stays on GPT-Live");
      {
        // SERVED (switch on, fr): « openai_live » + an OpenAI model (the failover's; the worker's GPT-Live has its own).
        const pl = (await payload(phone.o1)) as WorkerPayload & { model?: string };
        assert.equal(pl.realtimeProvider, "openai_live", "on: the call is served GPT-Live");
        assert.ok(pl.model && /^gpt-realtime/.test(pl.model), `on: the payload model is an OpenAI realtime one (the failover's), never ${GPT_LIVE_PAIR.model} (${pl.model})`);
      }
      {
        // A Hebrew agent saved on GPT-Live (provoked by SQL: the save refuses it): its calls AND its test run on OpenAI,
        // and the view says so (storedMismatch: the test card's line).
        const { VOICE_TEST_PARAM } = await import("../../lib/live-test/voice-test-profile");
        const test = async () => {
          const marker = Buffer.from(JSON.stringify({ connectorId: K.o1, profile: {} }), "utf8").toString("base64url");
          return JSON.parse(await (await buildInboundConfig(new URLSearchParams({ userId: O, [VOICE_TEST_PARAM]: marker }), fx)).text()) as WorkerPayload & { voiceTestVoice?: unknown };
        };
        const frTest = await test();
        assert.ok(frTest.voiceTestVoice && frTest.realtimeProvider === "openai_live", "presence: fr, nothing edited → the test runs on GPT-Live");
        await db.execute(sql`UPDATE connectors SET voice_config = jsonb_set(voice_config, '{language,preferred}', '"he"') WHERE id = ${K.o1}`);
        const mm = (await view(O, K.o1)).engineChoice!.storedMismatch;
        assert.ok(mm && mm.language === "he" && /realtime/i.test(mm.served.name), `he: the view names the engine served instead (${JSON.stringify(mm)})`);
        assert.equal((await payload(phone.o1)).realtimeProvider ?? "openai", "openai", "he: the call on OpenAI");
        const heTest = await test();
        assert.ok(heTest.voiceTestVoice && (heTest.realtimeProvider ?? "openai") === "openai", "he: the test on OpenAI too");
        await db.execute(sql`UPDATE connectors SET voice_config = jsonb_set(voice_config, '{language,preferred}', '"fr"') WHERE id = ${K.o1}`);
      }
      // OFF again (VP rolls the switch back) with the agent STORED on GPT-Live: its calls are served OpenAI, so the view
      // shows THAT pair as current (honest), never GPT-Live as an option and never an « admin » flag; it renders; a
      // re-save without an engine change is accepted and KEEPS openai_live (#868: not a new choice).
      delete process.env.GPT_LIVE_SERVED;
      {
        // NOT served (switch off): OpenAI with an OpenAI model, never the GPT-Live model id (#874).
        const pl = (await payload(phone.o1)) as WorkerPayload & { model?: string };
        assert.equal(pl.realtimeProvider ?? "openai", "openai", "off: the call is served OpenAI");
        assert.ok(pl.model && /^gpt-realtime/.test(pl.model) && pl.model !== GPT_LIVE_PAIR.model, `off: an OpenAI realtime model, never ${GPT_LIVE_PAIR.model} (${pl.model})`);
      }
      gv = await view(O, K.o1);
      assert.ok(!gv.engineChoice!.options.some((o) => o.key === GL_KEY), "off again: GPT-Live is not an option (not even as the current)");
      assert.equal(gv.engineChoice!.current, OPENAI_KEY, "off again: current = the OpenAI pair the calls are served on");
      assert.ok(!gv.engineChoice!.options.some((o) => (o as { adminOnly?: boolean }).adminOnly), "off again: no « admin » flag on any option");
      assert.ok(gv.byOption![OPENAI_KEY].byLanguage.fr, "off again: the current option renders (fr)");
      gr = await patch(O, K.o1, { profile: { style: { speed: 2 } }, engineTag: gv.byOption![OPENAI_KEY].byLanguage.fr.engineTag, ifMatch: gv.ifMatch });
      assert.equal(gr.status, 200, `off again: a re-save without an engine change → accepted (${JSON.stringify(gr.body?.error)})`);
      assert.equal((await stored(K.o1))!.engine, "openai_live", "off again: still stored GPT-Live");
      // Back to auto (switch on so the view lists its key), leaving the agent as section C left it.
      process.env.GPT_LIVE_SERVED = "on";
      gv = await view(O, K.o1);
      gr = await patch(O, K.o1, { profile: {}, engineTag: gv.byOption!.auto.byLanguage.fr.engineTag, ifMatch: gv.ifMatch, engineOption: "auto" });
      assert.equal(gr.status, 200, `back to auto (${JSON.stringify(gr.body?.error)})`);
      // Moved off it: it can't be picked again.
      gv = gr.body as View;
      assert.ok(!gv.engineChoice!.options.some((o) => o.key === GL_KEY), "moved to another engine: GPT-Live is no longer listed");
      gr = await patch(O, K.o1, { profile: { voiceId: storedId }, engineTag: gv.byOption![OPENAI_KEY].byLanguage.fr.engineTag, ifMatch: gv.ifMatch, engineOption: GL_KEY });
      assert.deepEqual([gr.status, gr.body?.error], [409, "engine_changed"], "moved to another engine: picking it again is refused");
      assert.equal((await stored(K.o1))!.engine, "auto", "still on auto");
    } finally {
      if (prevServed === undefined) delete process.env.GPT_LIVE_SERVED;
      else process.env.GPT_LIVE_SERVED = prevServed;
    }
  }
  console.log("ok: L. GPT-Live: off → no option, a save naming it 409 nothing written; on → not a new choice (409, nothing written), an admin picks it, fr / en only (never he; presence: OpenAI lists he), saved openai_live, kept by its owner (other settings save; moved off → 409), served « openai_live » + an OpenAI model; off again → served OpenAI + an OpenAI model (never gpt-live-1.1), current = that OpenAI pair, a re-save keeps openai_live");

  // ── I. Decision 5: agent choice > product override (LAST: it sets an override) ──
  {
    const { setProductCatalogue } = await import("../../lib/products");
    const { DEFAULT_PRODUCT_CATALOGUE } = await import("../../lib/product-catalogue");
    const { noEngineOverrides } = await import("../../lib/engine-override");
    const { precedenceHooks, PRECEDENCE_FAILED_EVENT } = await import("../../lib/voice/agent-choice-precedence");
    const P = id(0xa6);
    const KP = { never: id(0x1101), explicit: id(0x1102) };
    await user(P, "vox", "openai");
    const pn = await connector(KP.never, P);
    const pe = await connector(KP.explicit, P);
    // The explicit agent: an OpenAI engine choice, stored as a save stores it (before the override exists).
    setSwitch(true);
    await unlimit();
    const pv = await view(P, KP.explicit);
    const oFr = pv.byOption![OPENAI_KEY].byLanguage.fr;
    const rr = await patch(P, KP.explicit, { profile: { voiceId: oFr.equivalentOf[storedId] ?? storedId, language: { preferred: "fr" } }, engineTag: oFr.engineTag, ifMatch: pv.ifMatch, engineOption: OPENAI_KEY });
    assert.equal(rr.status, 200, `explicit openai (${rr.body?.error})`);
    // The legacy row pinned to xai: an explicit choice too (H); re-pin H's language to fr? no: kept as is.
    // PROVOKED: a product override (xai) on the reception products every seeded account is entitled to.
    await setProductCatalogue(DEFAULT_PRODUCT_CATALOGUE, { ...noEngineOverrides(), reception: { engine: "xai", model: null }, reception_multi: { engine: "xai", model: null } });
    const phones: Array<[string, string]> = [["never", pn], ["explicit", pe], ["o2", phone.o2], ["g1", phone.g1], ["m", phone.m], ["o1", phone.o1]];
    setSwitch(false);
    const offP: Record<string, string> = {};
    for (const [n, ph] of phones) offP[n] = await payloadText(ph);
    assert.equal(workerSpeaks(JSON.parse(offP.never)).engine, "xai", "switch unset: the override applies to a never-chosen agent");
    assert.equal(workerSpeaks(JSON.parse(offP.explicit)).engine, "xai", "switch unset: the override beats the explicit agent (today)");
    setSwitch(true);
    for (const [n, ph] of phones) {
      const t = await payloadText(ph);
      if (n === "explicit" || n === "o2") continue;
      assert.equal(t, offP[n], `${n}: no explicit choice → byte-identical with the switch set`);
    }
    assert.equal(workerSpeaks(JSON.parse(await payloadText(pe))).engine, "openai", "switch set: the explicit choice beats the override");
    // o2 holds the admin's 2.1 pin (K): explicit too → its own engine.
    assert.equal(workerSpeaks(JSON.parse(await payloadText(phone.o2))).engine, "openai", "the admin pin (explicit) beats the override");
    // The view agrees with the call: the explicit agent's top-level tag is OpenAI's.
    assert.equal((await view(P, KP.explicit)).engineChoice!.current, OPENAI_KEY);
    // FAIL-OPEN: a throw inside the precedence → today's payload + ONE deduped event.
    const real = precedenceHooks.explicitChoice;
    precedenceHooks.explicitChoice = () => {
      throw new Error("mock precedence failure");
    };
    try {
      assert.equal(await payloadText(pe), offP.explicit, "a throw → TODAY's resolution (the override), never a failed config");
      assert.equal(await payloadText(pe), offP.explicit);
    } finally {
      precedenceHooks.explicitChoice = real;
    }
    let n = 0;
    for (let i = 0; i < 40; i++) {
      [{ n }] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = ${PRECEDENCE_FAILED_EVENT} AND user_id = ${P}`);
      if (n > 0) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    await new Promise((res) => setTimeout(res, 200));
    [{ n }] = await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = ${PRECEDENCE_FAILED_EVENT} AND user_id = ${P}`);
    assert.equal(n, 1, "ONE admin-only event for the account today");
    await setProductCatalogue(DEFAULT_PRODUCT_CATALOGUE, noEngineOverrides());
  }
  console.log("ok: I. decision 5: unset → today; set → no-choice agents byte-identical, explicit beats the override; a throw → today + one event");

  setSwitch(false);
  console.log("ALL ENGINE-CHOICE DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

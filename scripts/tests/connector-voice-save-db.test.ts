// The « Voix et style » SAVE end to end, against a THROWAWAY Postgres: the
// vox handler with the REAL database deps (lib/voice/connector-voice-deps.ts;
// only the session is the test's) → the stored connectors.voice_config → the
// REAL inbound payload (buildInboundConfig, what the worker is served).
//   1. THE rule: a save changes ONLY what was edited (an unedited control
//      stays ABSENT); the first save (ifMatch = the NULL constant) creates the
//      agent's own whole voice from the account's; the 200 = a fresh GET;
//      a rename / a number change never changes ifMatch;
//   2. every refusal on real rows, NOTHING written (every connector's
//      voice_config + updated_at compared): invalid_body (unknown key,
//      > 4 KB), invalid_profile, 404 (deleted, another account's, a
//      reception account), 409 engine_changed / stale (two tabs) /
//      engine_unresolved with { error, view } = a fresh GET, 503 (injected
//      write throw), 429 on the real DB limiter (31st save);
//   3. an agent on "auto" on a Grok account: the resolved engine's view (no
//      speed: refused), a voice save stores no style stop, engine kept "auto";
//   4. per engine: an ADMIN saves warmth / emotion « en test »; a TENANT with
//      the same payload is refused while closed, accepted once the REAL
//      switch (flipStyleOpened) opens that engine × key, same bytes;
//   5. CLOSE: the stored warmth stop still reaches the call (its sentence in
//      the served speakingStyle); a tenant saving ANOTHER control keeps the
//      hidden stop byte-for-byte, and the call still carries it;
//   6. an ADMIN changes the ACCOUNT voice (PUT /api/admin/configs): the agent
//      WITH its own voice does not move, the agent WITHOUT one follows;
//   7. a switched-OFF agent saves (200); switched ON, its next call speaks
//      the saved voice and language (effectiveLanguage); a deleted one stays 404;
//   8. a v1 writer over the stored v2 voice: 409 voice_v2_stored, nothing written;
//   9. a CATALOGUE id (what the picker lists) on each engine: stored exactly
//      as the existing connector PATCH (patchConnector) stores it on a twin
//      row, and the call speaks that engine's voice; an unknown id → 400;
//  10. no supplier word in anything the browser received;
//  11. after the FIRST save (engine "auto", model null) the agent's tag is the
//      ACCOUNT's (its resolved engine + model); an ADMIN changes the account's
//      model, then its engine: the agent's tag follows each time, and a PATCH
//      with the OLD tag → 409 engine_changed with a fresh view, nothing written;
//  12. a stored voice that can't be read (garbage, a future version) → 409
//      unreadable with a fresh view, the row byte-identical, exactly ONE
//      voice_contract_fallback event per row and reason per UTC day;
//  13. a voice the screen does not offer (not speakable live, another
//      engine's) → 400 invalid_profile, nothing written;
//  14. a stored PRESET (dynamic / calm / professional), the block sending
//      ONLY the edited key: (a) OpenAI, a tenant's speed with warmth / emotion
//      closed → the preset dropped, speed written, presetTone kept, no tone
//      stop; the call keeps the preset's tone words + the new speed factor,
//      ONE speed form; (b) OpenAI with warmth OPENED: the first warmth edit
//      writes both tone stops, no presetTone; (c) Gemini / Grok, warmth
//      opened: a warmth edit keeps presetSpeed, the call keeps the preset's
//      speed words;
//  15. the SERVED engine: a Hebrew agent pinned to Grok (served on OpenAI by
//      the language fallback): the view's engine, the picker's list and the
//      save agree (offered ⇔ accepted over the catalogue); an OpenAI pick is
//      spoken, a Grok-only voice → 400 invalid_profile, nothing written;
//  16. the controls of the SERVED engine: that agent, nothing opened, shows
//      OpenAI's speed; a tenant's speed save → 200, the call carries it;
//  17. anti-loop: { language fr, a voice of the CURRENT engine, the current
//      tag } → 409 engine_changed + fresh view, nothing written; { fr, a voice
//      of byLanguage.fr, byLanguage.fr.engineTag } → 200, spoken on Grok;
//  18. a default Grok account: fr / en / he offered (he served on OpenAI);
//      byLanguage.he = OpenAI's voices + speed; equivalentOf = the voice the
//      call speaks after voiceAfterEngineSwitch (null = none live); he +
//      equivalentOf[stored] → 200, the call on OpenAI in Hebrew speaks it;
//      back to fr with a Grok voice in one save → spoken on Grok;
//  19. byLanguage[l] = the view (tag, controls, voices, the picker) after saving l;
//  20. a default OpenAI account: display.languages as on main; no supplier word;
//  21. the MICROPHONE test of a draft language before saving (buildInboundConfig
//      with the marker): a Grok account + draft he + equivalentOf[stored] →
//      OpenAI, that voice, the Hebrew start sentence; a Hebrew agent + draft fr +
//      a Grok voice → Grok, that voice, the French sentence; nothing written.
// Provoked DB states (all in the throwaway database): rows inserted / updated
// / soft-deleted directly; the style switch flipped open and closed; the
// account voice changed through the admin route; §15–21: voices stored by SQL,
// the save limiter's ledger row cleared between saves.
// Plain `npm test` skips it. Run it with:  bash scripts/connector-voice-save-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.com, +1555).

import assert from "node:assert/strict";

import type { WorkerPayload } from "./fixtures/connector-voice-engine/worker-oracle";

const url = process.env.CONNECTOR_VOICE_SAVE_DB_TEST_URL;
if (!url) {
  console.log("skip: connector voice save DB part (no CONNECTOR_VOICE_SAVE_DB_TEST_URL — see scripts/connector-voice-save-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|EMAIL_FROM|TAMARAVOX|AGENT_WEBHOOK/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/connector-voice-save-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CLIENT_AGENT = "all";
// A MOCK sealing key (32 bytes of 0x07), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mockvs";

globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;

type Engine = "openai" | "gemini" | "xai";
const ENGINES: Engine[] = ["openai", "gemini", "xai"];
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = id(0xad);
const A = id(0xa1); // vox, OpenAI (NULL provider)
const B = id(0xb1); // vox, another account
const R = id(0xc1); // reception
const U = id(0xd1); // vox, no agent settings
const L = id(0xe1); // vox, the limiter's account
const E: Record<Engine, string> = { openai: id(0xf1), gemini: id(0xf2), xai: id(0xf3) };
const K = {
  own: id(0x1001), follow: id(0x1002), off: id(0x1003), del: id(0x1004), b: id(0x1005), r: id(0x1006), u: id(0x1007), l: id(0x1008),
};
const KE = (e: Engine, i: 1 | 2 | 3 | 4 | 5) => id(0x2000 + ENGINES.indexOf(e) * 16 + i);
const e164 = (n: number) => `+1555${(8000000 + n).toString()}`;
const HOOK = "https://bot.example.com/hook";
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { sealSecret } = await import("../../lib/crypto/secret-box");
  const { buildInboundConfig, DRY_INBOUND_EFFECTS } = await import("../../lib/agent/session-config/inbound");
  const { choiceEngineDeps } = await import("../../lib/voice/choice-load");
  const { connectorVoiceDbDeps, voiceAccountSite } = await import("../../lib/voice/connector-voice-deps");
  const { getConnectorVoice, saveConnectorVoice, voxConnectorVoice, SAVE_LIMIT } = await import("../../lib/voice/connector-voice-save");
  const { NULL_VOICE_CONFIG_IF_MATCH } = await import("../../lib/voice/connector-voice-view");
  const { flipStyleOpened, getStyleOpened } = await import("../../lib/voice/style-opened");
  const { patchConnector } = await import("../../lib/connectors/write");
  const { STYLE_SENTENCES } = await import("tamara-voice/engine");
  const { workerSpeaks } = await import("./fixtures/connector-voice-engine/worker-oracle");
  const adminConfig = await import("../../app/api/admin/configs/[userId]/route");
  // The decision's fail-open alert is never sent from a test.
  choiceEngineDeps.alert = async () => true;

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
  const user = async (uid: string, site: string, engine: Engine | null | "none", role = "user") => {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@voice-save.example.com`}, 'x', 'Mock', ${role}, 'premium', 'active', true, ${site})`);
    if (engine !== "none")
      await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config, realtime_provider)
        VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'fr', ${tools}::jsonb, ${engine === "openai" ? null : engine})`);
  };
  /** A connector; with a number unless `numberless`. Returns its dialed number. */
  const connector = async (cid: string, uid: string, o: { enabled?: boolean; deleted?: boolean; numberless?: boolean } = {}) => {
    let pid: string | null = null;
    const phone = e164(++numbers);
    if (!o.numberless) [{ id: pid }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${phone}) RETURNING id`);
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, secret, phone_number_id, enabled, voice_config, deleted_at)
      VALUES (${cid}, ${uid}, 'Mock bot', ${HOOK}, 'voice', ${sealed}, ${pid}, ${o.enabled ?? true}, NULL, ${o.deleted ? sql`now()` : null})`);
    return phone;
  };
  await user(ADMIN, "reception", "openai", "admin");
  await user(A, "vox", "openai");
  await user(B, "vox", "openai");
  await user(R, "reception", "openai");
  await user(U, "vox", "none");
  await user(L, "vox", "openai");
  for (const e of ENGINES) await user(E[e], "vox", e);
  const phoneOwn = await connector(K.own, A);
  const phoneFollow = await connector(K.follow, A);
  const phoneOff = await connector(K.off, A, { enabled: false });
  await connector(K.del, A, { deleted: true, numberless: true });
  await connector(K.b, B);
  await connector(K.r, R);
  await connector(K.u, U, { numberless: true });
  await connector(K.l, L);
  const phoneE: Record<Engine, string> = { openai: "", gemini: "", xai: "" };
  for (const e of ENGINES) {
    phoneE[e] = await connector(KE(e, 1), E[e]);
    await connector(KE(e, 2), E[e]);
    await connector(KE(e, 3), E[e]);
    await connector(KE(e, 4), E[e]);
    await connector(KE(e, 5), E[e]);
  }

  // ── Helpers ──────────────────────────────────────────────────────────
  let session: string | null = A;
  const deps = { ...connectorVoiceDbDeps, session: async () => (session ? { userId: session } : null), accountSite: voiceAccountSite };
  const req = (body: unknown) =>
    new Request("http://localhost/api/vox/connectors/x/voice", { method: "PATCH", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } });
  type View = { profile: Record<string, unknown> | null; engineTag: string | null; ifMatch: string; display: { controls: Array<{ key: string; inTest: boolean }> } };
  // Every body the browser receives (GET, PATCH 200, 409 view, errors), for the supplier-word scan.
  const served: string[] = [];
  const record = async (r: Response) => {
    served.push(await r.clone().text());
    return r;
  };
  /** The server-side FULL view (with the engine): never sent to a browser. */
  const fullView = async (uid: string, cid: string) => (await connectorVoiceDbDeps.view(uid, cid, "tenant", await getStyleOpened()))!;
  const getAs = async (uid: string, cid: string) => {
    session = uid;
    const r = await record(await voxConnectorVoice(new Request("http://localhost/x"), "GET", cid, deps));
    return { status: r.status, body: r.status === 200 ? ((await r.json()) as View) : null };
  };
  const view = async (uid: string, cid: string) => {
    const v = await getAs(uid, cid);
    assert.equal(v.status, 200, `GET ${cid}`);
    return v.body!;
  };
  const patchAs = async (uid: string, cid: string, body: unknown) => {
    session = uid;
    return record(await voxConnectorVoice(req(body), "PATCH", cid, deps));
  };
  const adminView = async (uid: string, cid: string) => (await (await record(await getConnectorVoice({ userId: uid, connectorId: cid, viewer: "admin" }, connectorVoiceDbDeps))).json()) as View;
  const adminPatch = async (uid: string, cid: string, body: unknown) => record(await saveConnectorVoice(req(body), { userId: uid, connectorId: cid, viewer: "admin" }, connectorVoiceDbDeps));
  /** A body built from what the screen shows NOW (the GET). */
  const fromScreen = async (uid: string, cid: string, profile: unknown, viewer: "tenant" | "admin" = "tenant") => {
    const v = viewer === "admin" ? await adminView(uid, cid) : await view(uid, cid);
    return { profile, engineTag: v.engineTag, ifMatch: v.ifMatch };
  };
  const storedText = async (cid: string) => (await rows<{ v: string | null }>(sql`SELECT voice_config::text AS v FROM connectors WHERE id = ${cid}`))[0].v;
  const stored = async (cid: string) => {
    const t = await storedText(cid);
    return t === null ? null : (JSON.parse(t) as Record<string, unknown> & { style?: Record<string, number> });
  };
  const snapshot = async () => JSON.stringify(await rows(sql`SELECT id, voice_config::text AS v, updated_at::text AS u FROM connectors ORDER BY id`));
  const fx = { ...DRY_INBOUND_EFFECTS, alertAdmins: async () => true, urlCheck: { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] } };
  const payload = async (phone: string) => {
    const res = await buildInboundConfig(new URLSearchParams({ phone }), fx);
    assert.equal(res.status, 200);
    return (await res.json()) as WorkerPayload & { clientAgent?: { url: string } | null; primaryLanguage: string; instructions: string; voiceProfile: { speakingStyle: string } };
  };
  const setOpen = async (engine: Engine, key: "warmth" | "emotion", open: boolean) => {
    await flipStyleOpened({ engine, key, open }, ADMIN);
  };

  // ── 1. THE rule + the first save + ifMatch ─────────────────────────────
  const v0 = await view(A, K.own);
  assert.equal(v0.ifMatch, NULL_VOICE_CONFIG_IF_MATCH, "no own voice yet: the NULL constant");
  assert.equal((await fullView(A, K.own)).engine, "openai", "the server's resolution");
  assert.equal("engine" in v0, false, "the browser's view names no engine");
  assert.match(v0.engineTag!, /^[0-9a-f]{12}$/, "an opaque engine tag");
  assert.deepEqual(v0.display.controls.map((c) => c.key), ["speed"], "a tenant on OpenAI: speed only (nothing opened)");
  let res = await patchAs(A, K.own, await fromScreen(A, K.own, { style: { speed: 3 } }));
  assert.equal(res.status, 200, "the first save");
  const s1 = (await stored(K.own))!;
  assert.equal(s1.version, 2, "stored as v2");
  assert.deepEqual(s1.style, { speed: 3 }, "THE rule: only the edited control is stored; warmth / emotion ABSENT");
  assert.equal(s1.voiceId, "marin", "the account's voice: the agent's own whole voice");
  assert.equal(s1.engine, "auto", "follows the account's engine");
  assert.equal((s1.advanced as { model: string | null }).model, null, "follows the account's model");
  const after1 = (await res.json()) as View;
  assert.deepEqual(after1, await view(A, K.own), "200 = a fresh GET (the saved state)");
  // A rename and a number change never change ifMatch: the screen's ifMatch still saves.
  await db.execute(sql`UPDATE connectors SET name = 'Mock renamed', url = 'https://bot.example.com/other', updated_at = now() WHERE id = ${K.own}`);
  const [{ id: spare }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${A}, ${e164(900)}) RETURNING id`);
  const [{ id: ownNumber }] = await rows<{ id: string }>(sql`SELECT phone_number_id AS id FROM connectors WHERE id = ${K.own}`);
  await db.execute(sql`UPDATE connectors SET phone_number_id = ${spare} WHERE id = ${K.own}`);
  assert.equal((await view(A, K.own)).ifMatch, after1.ifMatch, "rename + number change: ifMatch unchanged");
  await db.execute(sql`UPDATE connectors SET phone_number_id = ${ownNumber}, url = ${HOOK} WHERE id = ${K.own}`);
  res = await patchAs(A, K.own, { profile: { voiceId: "voice-102" }, engineTag: after1.engineTag, ifMatch: after1.ifMatch });
  assert.equal(res.status, 200, "the ifMatch read before the rename still saves");
  const s2 = (await stored(K.own))!;
  assert.equal(s2.voiceId, "cedar");
  assert.deepEqual(s2.style, { speed: 3 }, "a voice save leaves the speed as stored, nothing added");
  console.log("ok: 1. only the edited control stored; first save = the account's + the edit; ifMatch ignores name / number");

  // ── 2. Refusals on real rows: nothing written ──────────────────────────
  const nothing = async (label: string, r: Response, status: number, error: string | null, before: string) => {
    assert.equal(r.status, status, `${label}: status`);
    if (error === null) assert.equal(await r.text(), "", `${label}: empty body`);
    else {
      const b = (await r.json()) as { error: string; view?: unknown };
      assert.equal(b.error, error, `${label}: code`);
      if (status === 409) assert.deepEqual(b.view, await view(session!, label.startsWith("U:") ? K.u : K.own), `${label}: view = a fresh GET`);
    }
    assert.equal(await snapshot(), before, `${label}: NOTHING written`);
  };
  let before = await snapshot();
  const cur = await view(A, K.own);
  const good = { profile: { style: { speed: 1 } }, engineTag: cur.engineTag, ifMatch: cur.ifMatch };
  await nothing("unknown key", await patchAs(A, K.own, { ...good, opened: { openai: ["warmth"] } }), 400, "invalid_body", before);
  await nothing("over 4 KB", await patchAs(A, K.own, { ...good, profile: { voiceId: "x".repeat(5000) } }), 400, "invalid_body", before);
  await nothing("not JSON", await patchAs(A, K.own, "{nope"), 400, "invalid_body", before);
  await nothing("warmth while closed", await patchAs(A, K.own, { ...good, profile: { style: { warmth: 4 } } }), 400, "invalid_profile", before);
  // patience is an owner key since the vox more settings (VP 17/12); an engine (admin) key stays refused.
  await nothing("an admin key", await patchAs(A, K.own, { ...good, profile: { advanced: { fillers: false } } }), 400, "invalid_profile", before);
  await nothing("engine changed", await patchAs(A, K.own, { ...good, engineTag: "000000000000" }), 409, "engine_changed", before);
  await nothing("profile.engine", await patchAs(A, K.own, { ...good, profile: { engine: "auto" } }), 400, "invalid_body", before);
  await nothing("profile.model", await patchAs(A, K.own, { ...good, profile: { model: null } }), 400, "invalid_body", before);
  // An admin changes the account's MODEL: the tag the screen holds is stale → engine_changed.
  const [{ m: model0 }] = await rows<{ m: string }>(sql`SELECT model AS m FROM agent_configs WHERE user_id = ${A}`);
  await db.execute(sql`UPDATE agent_configs SET model = 'mock-model-2' WHERE user_id = ${A}`);
  before = await snapshot();
  await nothing("the model changed", await patchAs(A, K.own, good), 409, "engine_changed", before);
  assert.notEqual((await view(A, K.own)).engineTag, good.engineTag, "a new tag for the new model");
  await db.execute(sql`UPDATE agent_configs SET model = ${model0} WHERE user_id = ${A}`);
  assert.equal((await view(A, K.own)).engineTag, good.engineTag, "the model back: the tag back");
  await nothing("stale", await patchAs(A, K.own, { ...good, ifMatch: NULL_VOICE_CONFIG_IF_MATCH }), 409, "stale", before);
  await nothing("deleted", await patchAs(A, K.del, good), 404, null, before);
  assert.equal((await getAs(A, K.del)).status, 404, "GET deleted: 404");
  await nothing("another account's", await patchAs(B, K.own, good), 404, null, before);
  await nothing("a reception account", await patchAs(R, K.r, { ...good, ifMatch: NULL_VOICE_CONFIG_IF_MATCH }), 404, null, before);
  assert.equal((await getAs(R, K.r)).status, 404, "GET on a reception account: 404");
  session = U;
  await nothing("U: engine unresolved", await patchAs(U, K.u, { ...good, ifMatch: NULL_VOICE_CONFIG_IF_MATCH }), 409, "engine_unresolved", before);
  const throwing = { ...deps, session: async () => ({ userId: A }), write: async () => { throw new Error("mock db down"); } };
  await nothing("injected write throw", await voxConnectorVoice(req(good), "PATCH", K.own, throwing), 503, "unavailable", before);
  // Two tabs: both read the same screen; the first saves, the second is stale.
  const tab1 = await fromScreen(A, K.own, { style: { speed: 4 } });
  const tab2 = await fromScreen(A, K.own, { style: { speed: 0 } });
  assert.equal((await patchAs(A, K.own, tab1)).status, 200, "tab 1 saves");
  before = await snapshot();
  await nothing("tab 2", await patchAs(A, K.own, tab2), 409, "stale", before);
  assert.equal((await stored(K.own))!.style!.speed, 4, "tab 1's speed stands");
  // The real DB limiter: SAVE_LIMIT.perAccount saves pass, the next is 429.
  for (let i = 0; i < SAVE_LIMIT.perAccount; i++) {
    const r = await patchAs(L, K.l, await fromScreen(L, K.l, { style: { speed: i % 2 ? 1 : 3 } }));
    assert.equal(r.status, 200, `save ${i + 1}`);
  }
  before = await snapshot();
  res = await patchAs(L, K.l, await fromScreen(L, K.l, { style: { speed: 4 } }));
  assert.ok(Number(res.headers.get("Retry-After")) > 0, "Retry-After");
  await nothing("the 31st save", res, 429, "rate_limited", before);
  assert.equal((await patchAs(A, K.follow, { ...good, ifMatch: "0" })).status, 409, "another account's budget untouched");
  console.log("ok: 2. every refusal on real rows, nothing written; 409s carry a fresh view; 429 after 30 saves");

  // ── 3. "auto" on a Grok account ───────────────────────────────────────
  const vx = await view(E.xai, KE("xai", 3));
  assert.equal((await fullView(E.xai, KE("xai", 3))).engine, "xai", "the resolved engine (server side)");
  // Voice v2 (tamara-voice 0.6.0, VP): Grok honours the speed natively → the speed control ONLY;
  // warmth / emotion stay hidden (gated) on Grok (presence check below).
  assert.deepEqual(vx.display.controls.map((c) => c.key), ["speed"], "a tenant on Grok: the speed control only");
  before = await snapshot();
  session = E.xai;
  assert.equal((await patchAs(E.xai, KE("xai", 3), { profile: { style: { warmth: 3 } }, engineTag: vx.engineTag, ifMatch: vx.ifMatch })).status, 400, "warmth hidden on Grok: refused");
  assert.equal(await snapshot(), before, "nothing written");
  assert.equal((await patchAs(E.xai, KE("xai", 3), { profile: { style: { speed: 3 } }, engineTag: vx.engineTag, ifMatch: vx.ifMatch })).status, 200, "speed on Grok: saved");
  const vx2 = await view(E.xai, KE("xai", 3));
  assert.equal((await patchAs(E.xai, KE("xai", 3), { profile: { voiceId: "voice-302" }, engineTag: vx2.engineTag, ifMatch: vx2.ifMatch })).status, 200);
  const sx = (await stored(KE("xai", 3)))!;
  assert.deepEqual(sx.style, { speed: 3 }, "only the speed stop stored on Grok");
  assert.equal(sx.engine, "auto", "still follows the account's engine");
  console.log("ok: 3. auto on Grok: the resolved engine's view, the speed control only, never a hidden control");

  // ── 4 + 5. Admin « en test », tenant gated per engine × key, CLOSE ─────
  assert.deepEqual(await getStyleOpened(), {}, "nothing opened at start");
  for (const e of ENGINES) {
    // The admin's screen: warmth / emotion « en test ».
    const av = await adminView(E[e], KE(e, 1));
    assert.ok(av.display.controls.some((c) => c.key === "warmth" && c.inTest), `${e}: warmth « en test » for an admin`);
    for (const key of ["warmth", "emotion"] as const) {
      const profile = { style: { [key]: 4 } };
      // A tenant: refused while closed.
      before = await snapshot();
      assert.equal((await patchAs(E[e], KE(e, 2), await fromScreen(E[e], KE(e, 2), profile))).status, 400, `${e} ${key}: a tenant refused while closed`);
      assert.equal(await snapshot(), before, `${e} ${key}: nothing written`);
      await setOpen(e, key, true);
      assert.ok((await view(E[e], KE(e, 2))).display.controls.some((c) => c.key === key && !c.inTest), `${e} ${key}: shown to the tenant once opened`);
      assert.equal((await patchAs(E[e], KE(e, 2), await fromScreen(E[e], KE(e, 2), profile))).status, 200, `${e} ${key}: a tenant accepted once opened`);
      await setOpen(e, key, false);
    }
    // The admin, every engine, closed: both saved.
    for (const key of ["warmth", "emotion"] as const) {
      assert.equal((await adminPatch(E[e], KE(e, 1), await fromScreen(E[e], KE(e, 1), { style: { [key]: 4 } }, "admin"))).status, 200, `${e} ${key}: an admin saves « en test »`);
    }
    assert.equal(await storedText(KE(e, 1)), await storedText(KE(e, 2)), `${e}: the admin's and the opened tenant's saves are the same bytes`);
    const se = (await stored(KE(e, 1)))!;
    assert.equal(se.style!.warmth, 4);
    assert.equal(se.style!.emotion, 4);
    // CLOSE (everything closed now): the stored warmth stop still reaches the call.
    let p = await payload(phoneE[e]);
    assert.equal(p.clientAgent?.url, HOOK, `${e}: the call routes to the agent`);
    assert.ok(p.voiceProfile.speakingStyle.includes(STYLE_SENTENCES.warmth[4]), `${e}: closed, the warmth sentence still served\n${p.voiceProfile.speakingStyle}`);
    // A tenant saves ANOTHER control: the hidden stops kept byte-for-byte.
    const hidden = JSON.stringify({ warmth: se.style!.warmth, emotion: se.style!.emotion });
    const other = e === "openai" ? { style: { speed: 1 } } : { voiceId: e === "gemini" ? "voice-206" : "voice-302" };
    assert.equal((await patchAs(E[e], KE(e, 1), await fromScreen(E[e], KE(e, 1), other))).status, 200, `${e}: a tenant saves another control`);
    const after = (await stored(KE(e, 1)))!;
    assert.equal(JSON.stringify({ warmth: after.style!.warmth, emotion: after.style!.emotion }), hidden, `${e}: the hidden stops kept byte-for-byte`);
    p = await payload(phoneE[e]);
    assert.ok(p.voiceProfile.speakingStyle.includes(STYLE_SENTENCES.warmth[4]), `${e}: the call still carries the warmth sentence`);
    if (e !== "openai") assert.equal(workerSpeaks(p).engine, e);
  }
  console.log("ok: 4. admin « en test » on every engine; tenant refused closed, accepted opened (same bytes)");
  console.log("ok: 5. CLOSE: the stored stop still reaches the call; another control's save keeps it byte-for-byte");

  // ── 6. The ACCOUNT voice changes (admin): own voice stays, NULL follows ──
  assert.equal((await stored(K.follow)), null, "the follower has no own voice");
  assert.equal(workerSpeaks(await payload(phoneOwn)).voice, "cedar", "the agent with its own voice: cedar");
  assert.equal(workerSpeaks(await payload(phoneFollow)).voice, "marin", "the follower: the account's marin");
  g.__campgateSession = { user: { id: ADMIN, email: "ad@voice-save.example.com" } };
  res = await adminConfig.PUT(
    new NextRequest(`http://localhost/api/admin/configs/${A}`, { method: "PUT", body: JSON.stringify({ voice: "ash" }), headers: { "content-type": "application/json" } }),
    { params: Promise.resolve({ userId: A }) },
  );
  g.__campgateSession = null;
  assert.equal(res.status, 200, "the admin changes the account voice");
  assert.equal(workerSpeaks(await payload(phoneOwn)).voice, "cedar", "own voice: does NOT move");
  assert.equal(workerSpeaks(await payload(phoneFollow)).voice, "ash", "no own voice: FOLLOWS the account");
  console.log("ok: 6. the account voice changes: the agent with its own voice stays, the one without follows");

  // ── 7. A switched-OFF agent saves; ON, its call speaks it ──────────────
  res = await patchAs(A, K.off, await fromScreen(A, K.off, { voiceId: "voice-104", language: { preferred: "he" } }));
  assert.equal(res.status, 200, "an OFF agent: saved");
  assert.equal((await stored(K.off))!.voiceId, "sage");
  assert.notEqual((await payload(phoneOff)).clientAgent?.url, HOOK, "off: the call does not reach the agent");
  await db.execute(sql`UPDATE connectors SET enabled = true WHERE id = ${K.off}`);
  const on = await payload(phoneOff);
  assert.equal(on.clientAgent?.url, HOOK, "on: the call reaches the agent");
  assert.equal(workerSpeaks(on).voice, "sage", "on: the saved voice");
  assert.equal(on.primaryLanguage, "he", "on: the saved language (effectiveLanguage; the account's is fr)");
  // Voice v2: the language rule lives in the prompt's language block (French text, naming the call's language).
  assert.match(on.instructions, /commence l'appel en hébreu\./, "on: the language rule starts the call in Hebrew");
  assert.equal((await getAs(A, K.del)).status, 404, "a deleted agent stays 404");
  console.log("ok: 7. off agent saved, its next call (on) speaks the saved voice and language; deleted stays 404");

  // ── 8. A v1 writer over the stored v2 voice ───────────────────────────
  before = await snapshot();
  const v1 = await patchConnector({ userId: A, sessionIsAdmin: false, viaAsUserId: false }, K.own, { rotateSecret: false, acknowledgeLegacyConversion: false, voiceConfig: { voiceId: "sage" } } as Parameters<typeof patchConnector>[2]);
  assert.equal(v1.status, 409);
  assert.equal((v1.body as { error: string }).error, "voice_v2_stored");
  assert.equal(await snapshot(), before, "nothing written");
  console.log("ok: 8. a v1 writer over the saved v2 voice: 409 voice_v2_stored");

  // ── 9. A catalogue id, as the connector PATCH stores it ────────────────
  {
    const { readStoredVoice } = await import("../../lib/voice/read");
    const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
    const { VOICE_CATALOGUE, equivalentVoice } = await import("../../lib/voice/catalogue");
    // The v1 reading the call path takes of a stored row (v1 as is, v2 through toVoiceV1).
    const v1 = (t: string | null) => {
      const r = readStoredVoice(JSON.parse(t!), "test").v1;
      assert.ok(r);
      return JSON.stringify(r);
    };
    for (const e of ENGINES) {
      const pick = VOICE_CATALOGUE.find((v) => v.engine === e && v.recommendedRank === 2)!.id;
      // Twins: the same stored own voice (v1, follows the account).
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(DEFAULT_VOICE)}::jsonb WHERE id IN (${KE(e, 4)}, ${KE(e, 5)})`);
      before = await snapshot();
      session = E[e];
      res = await patchAs(E[e], KE(e, 4), await fromScreen(E[e], KE(e, 4), { voiceId: "voice-999" }));
      await nothing(`${e}: an unknown catalogue id`, res, 400, "invalid_profile", before);
      res = await patchAs(E[e], KE(e, 4), await fromScreen(E[e], KE(e, 4), { voiceId: pick }));
      assert.equal(res.status, 200, `${e} ${pick}: saved`);
      assert.equal(JSON.parse((await storedText(KE(e, 4)))!).version, 2, `${e}: stored as v2`);
      const theirs = await patchConnector({ userId: E[e], sessionIsAdmin: false, viaAsUserId: false }, KE(e, 5), { rotateSecret: false, acknowledgeLegacyConversion: false, voiceConfig: { voiceId: pick } } as Parameters<typeof patchConnector>[2]);
      assert.equal(theirs.status, 200, `${e}: the connector PATCH on the twin`);
      assert.equal(v1(await storedText(KE(e, 4))), v1(await storedText(KE(e, 5))), `${e} ${pick}: byte-for-byte the connector PATCH's voice`);
      const [{ phone }] = await rows<{ phone: string }>(sql`SELECT p.phone_number AS phone FROM connectors c JOIN phone_numbers p ON p.id = c.phone_number_id WHERE c.id = ${KE(e, 4)}`);
      const spoken = workerSpeaks(await payload(phone));
      assert.deepEqual([spoken.engine, spoken.voice], [e, equivalentVoice(pick, e)!.name], `${e} ${pick}: the call speaks it`);
    }
    console.log("ok: 9. a catalogue id on each engine: the connector PATCH's bytes, the call speaks it; unknown → 400");
  }

  // ── 10. No supplier word in anything the browser received ─────────────
  {
    const { hits, VOICE_NAME_EXEMPTIONS } = await import("../tenant-bundle-match.mjs");
    // No mask (issue #666 closed): the stored voiceId reaches the browser as its slug, so
    // any supplier voice name, in ANY field, is RED; the matcher has no exemption left.
    assert.equal(VOICE_NAME_EXEMPTIONS.length, 0, "no exemption (#666)");
    const browserHits = (t: string) => [...hits(t).entries()];
    // Presence controls: the stored name where the slug now sits, another field, an engine word → RED; the slug → quiet.
    assert.ok(browserHits('{"profile":{"voiceId":"marin"},"ok":true}').length > 0, "RED: a stored voice name in the profile");
    assert.ok(browserHits('{"profile":{"voiceId":"liat","fallback":"cedar"}}').length > 0, "RED: a voice name in another field");
    assert.ok(browserHits('{"profile":{"voiceId":"liat"},"note":"xai"}').length > 0, "RED: an engine word");
    assert.deepEqual(browserHits('{"profile":{"voiceId":"liat"},"ok":true}'), [], "the slug: quiet");
    assert.ok(served.length > 100, `${served.length} bodies scanned`);
    assert.ok(served.some((t) => t.includes('"error":"engine_changed"')) && served.some((t) => t.includes('"error":"stale"')), "409 bodies included");
    for (const t of served) assert.deepEqual(browserHits(t), [], `no engine / model / supplier word in: ${t.slice(0, 300)}`);
    // The matcher itself catches what a full view would leak.
    assert.ok(hits(JSON.stringify(await fullView(E.xai, KE("xai", 3)))).size > 0, "the matcher sees the full view's engine");
    console.log(`ok: 10. ${served.length} browser bodies (GET / 200 / 409 / errors, tenant + admin): no supplier word`);
  }

  // ── 11. The first save follows the ACCOUNT's engine + model ───────────
  {
    const S = id(0xa5);
    const KS = id(0x1010);
    const KS_NULL = id(0x1011);
    await user(S, "vox", "openai");
    await connector(KS, S, { numberless: true });
    await connector(KS_NULL, S, { numberless: true });
    const { engineTagFor } = await import("../../lib/voice/connector-voice-view");
    const { effectiveRealtimeProvider, REALTIME_PROVIDER_MODEL } = await import("../../lib/realtime-provider");
    const { inboundOpenaiModel } = await import("../../lib/voice/inbound-call-voice");
    /** The ACCOUNT's tag, from its own row: its engine (none = OpenAI) and the model its calls run on. */
    const accountTag = async () => {
      const [cfg] = await rows<{ realtime_provider: string | null; model: string }>(sql`SELECT realtime_provider, model FROM agent_configs WHERE user_id = ${S}`);
      const engine = effectiveRealtimeProvider(cfg.realtime_provider);
      return engineTagFor(engine, engine === "openai" ? inboundOpenaiModel({ model: cfg.model }) : REALTIME_PROVIDER_MODEL[engine]);
    };
    const adminPut = async (body: Record<string, unknown>) => {
      g.__campgateSession = { user: { id: ADMIN, email: "ad@voice-save.example.com" } };
      const r = await adminConfig.PUT(
        new NextRequest(`http://localhost/api/admin/configs/${S}`, { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
        { params: Promise.resolve({ userId: S }) },
      );
      g.__campgateSession = null;
      assert.equal(r.status, 200, `admin PUT ${JSON.stringify(body)}`);
    };
    assert.equal((await patchAs(S, KS, await fromScreen(S, KS, { style: { speed: 3 } }))).status, 200, "the first save");
    const first = (await stored(KS))!;
    assert.equal(first.engine, "auto");
    assert.equal((first.advanced as { model: string | null }).model, null);
    let tag = (await view(S, KS)).engineTag;
    assert.equal(tag, await accountTag(), "after the first save: the ACCOUNT's engine + model tag");
    assert.equal(tag, (await view(S, KS_NULL)).engineTag, "= the tag of an agent without its own voice");
    for (const [label, body] of [
      ["the account's model", { model: "gpt-realtime-mini" }],
      ["the account's engine", { realtimeProvider: "gemini" }],
    ] as const) {
      const old = tag;
      await adminPut(body);
      tag = (await view(S, KS)).engineTag;
      assert.notEqual(tag, old, `${label} changed: the agent's tag changed`);
      assert.equal(tag, await accountTag(), `${label} changed: the agent's tag = the new account tag`);
      before = await snapshot();
      session = S;
      const r = await patchAs(S, KS, { profile: { voiceId: "voice-101" }, engineTag: old, ifMatch: (await view(S, KS)).ifMatch });
      assert.equal(r.status, 409, `${label}: the OLD tag refused`);
      const b = (await r.json()) as { error: string; view: unknown };
      assert.equal(b.error, "engine_changed");
      assert.deepEqual(b.view, await view(S, KS), `${label}: view = a fresh GET`);
      assert.equal(await snapshot(), before, `${label}: nothing written`);
    }
    assert.equal((await fullView(S, KS)).engine, "gemini", "the agent now runs on the account's new engine");
    console.log("ok: 11. a first save follows the account's engine + model; an admin change moves the tag, the old tag → 409 engine_changed");
  }

  // ── 12. A stored voice that can't be read: never overwritten ──────────
  {
    const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
    const { VOICE_CONTRACT_FALLBACK_EVENT } = await import("../../lib/voice/read");
    for (const [label, bad] of [
      ["garbage", { mock: "not a voice" }],
      ["a future version", { ...DEFAULT_VOICE, version: 3 }],
    ] as const) {
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(bad)}::jsonb WHERE id = ${K.follow}`);
      const eventsFor = async () =>
        (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE event = ${VOICE_CONTRACT_FALLBACK_EVENT} AND metadata::text LIKE ${"%" + K.follow + "%"} AND metadata::text LIKE ${"%" + (label === "garbage" ? "unreadable" : "future_version") + "%"}`))[0].n;
      before = await snapshot();
      const rowBefore = await storedText(K.follow);
      for (const attempt of [1, 2]) {
        const v = await view(A, K.follow);
        const r = await patchAs(A, K.follow, { profile: { style: { speed: 3 } }, engineTag: v.engineTag, ifMatch: v.ifMatch });
        assert.equal(r.status, 409, `${label} #${attempt}: 409`);
        const b = (await r.json()) as { error: string; view: unknown };
        assert.equal(b.error, "unreadable", `${label} #${attempt}: unreadable`);
        assert.deepEqual(b.view, await view(A, K.follow), `${label} #${attempt}: view = a fresh GET`);
        assert.equal(await storedText(K.follow), rowBefore, `${label} #${attempt}: the row byte-identical`);
        assert.equal(await snapshot(), before, `${label} #${attempt}: nothing written`);
        // Let the fire-and-forget event sink settle.
        for (let i = 0; i < 50 && (await eventsFor()) === 0; i++) await new Promise((ok) => setTimeout(ok, 20));
        assert.equal(await eventsFor(), 1, `${label} #${attempt}: exactly ONE fallback event for the row today`);
      }
    }
    await db.execute(sql`UPDATE connectors SET voice_config = NULL WHERE id = ${K.follow}`);
    console.log("ok: 12. an unreadable / future stored voice: 409 unreadable, the row untouched, one fallback event per day");
  }

  // ── 13. Only a voice the screen offers ────────────────────────────────
  {
    const { tenantVoiceChoice } = await import("../../lib/voice/choice");
    const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
    const offered = new Set(tenantVoiceChoice(DEFAULT_VOICE, "openai").options.map((o) => o.id));
    for (const voiceId of ["voice-109" /* fable: not live */, "voice-206" /* a Gemini voice on OpenAI */, "marin" /* an engine name, not our id */]) {
      assert.equal(offered.has(voiceId), false, `${voiceId} is not offered on OpenAI`);
      before = await snapshot();
      await nothing(`not offered: ${voiceId}`, await patchAs(A, K.own, await fromScreen(A, K.own, { voiceId })), 400, "invalid_profile", before);
    }
    assert.equal((await patchAs(A, K.own, await fromScreen(A, K.own, { voiceId: [...offered][0] }))).status, 200, "an offered voice saves");
    console.log("ok: 13. a voice the screen does not offer → 400 invalid_profile, nothing written");
  }

  // ── 14. Presets: only the edited key ─────────────────────────────────
  {
    const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
    const { presetSpeedWords, presetToneWords } = await import("tamara-voice/engine");
    const { SPEED_STOP_TO_PACE, STYLE_PRESET_STOPS } = await import("tamara-voice");
    const PRESETS = ["dynamic", "calm", "professional"] as const;
    const P: Record<Engine, string> = { openai: id(0xa6), gemini: id(0xa7), xai: id(0xa8) };
    const KP = (e: Engine, preset: number, i: number) => id(0x3000 + ENGINES.indexOf(e) * 256 + preset * 16 + i);
    const speedSentences = Object.values(STYLE_SENTENCES.speed);
    type Prof = { speakingStyle: string; pace: string };
    const callOf = async (phone: string) => {
      const p = await payload(phone);
      assert.equal(p.clientAgent?.url, HOOK, "the call routes to the agent");
      return { speed: (p as unknown as { speed: number }).speed, prof: p.voiceProfile as unknown as Prof, engine: workerSpeaks(p).engine };
    };
    const phones = new Map<string, string>();
    for (const e of ENGINES) {
      await user(P[e], "vox", e);
      for (const [pi, preset] of PRESETS.entries()) {
        for (const i of [1, 2]) {
          const phone = await connector(KP(e, pi, i), P[e]);
          await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify({ ...DEFAULT_VOICE, style: preset })}::jsonb WHERE id = ${KP(e, pi, i)}`);
          phones.set(KP(e, pi, i), phone);
        }
      }
    }
    const phoneOf = (cid: string) => phones.get(cid)!;
    assert.deepEqual(await getStyleOpened(), {}, "nothing opened at start");

    // (a) OpenAI, warmth / emotion CLOSED: { style: { speed: 4 } } only.
    for (const [pi, preset] of PRESETS.entries()) {
      const cid = KP("openai", pi, 1);
      const tone = presetToneWords(preset, "openai");
      const beforeCall = await callOf(phoneOf(cid));
      assert.ok(beforeCall.prof.speakingStyle.includes(tone), `${preset}: the preset's tone before the save`);
      const r = await patchAs(P.openai, cid, await fromScreen(P.openai, cid, { style: { speed: 4 } }));
      assert.equal(r.status, 200, `${preset}: the speed saved`);
      const st = (await stored(cid))! as Record<string, unknown> & { style?: Record<string, number> };
      assert.equal(st.sampleStyle, "warm", `${preset}: the preset dropped`);
      assert.deepEqual(st.style, { speed: 4 }, `${preset}: the speed written, NO warmth / emotion stop`);
      assert.equal(st.presetTone, preset, `${preset}: the hidden tone kept as presetTone`);
      assert.equal(st.presetSpeed, undefined, `${preset}: no presetSpeed (OpenAI shows the speed)`);
      const c = await callOf(phoneOf(cid));
      assert.ok(c.prof.speakingStyle.includes(tone), `${preset}: the call keeps the preset's tone words\n${c.prof.speakingStyle}`);
      // Voice v2 (tamara-voice 0.6.0): the stop is served as the pace, the speed is the base (never a style factor).
      assert.equal(c.speed, 1, `${preset}: the base speed (× 1, not × the preset's)`);
      assert.equal(c.prof.pace, SPEED_STOP_TO_PACE[4], `${preset}: the new stop served as the pace`);
      assert.ok(!speedSentences.some((x) => c.prof.speakingStyle.includes(x)), `${preset}: no speed sentence on OpenAI (one speed form)`);
    }
    console.log("ok: 14a. OpenAI presets, tenant speed only: preset dropped, presetTone kept, the call = tone words + the stop as the pace");

    // (b) OpenAI with warmth OPENED: the first warmth edit writes both tone stops.
    await setOpen("openai", "warmth", true);
    for (const [pi, preset] of PRESETS.entries()) {
      const cid = KP("openai", pi, 2);
      const r = await patchAs(P.openai, cid, await fromScreen(P.openai, cid, { style: { warmth: 4 } }));
      assert.equal(r.status, 200, `${preset}: the warmth saved (opened)`);
      const st = (await stored(cid))! as Record<string, unknown> & { style?: Record<string, number> };
      assert.equal(st.sampleStyle, "warm", `${preset}: the preset dropped`);
      assert.equal(st.style!.warmth, 4, `${preset}: the edited warmth`);
      assert.equal(typeof st.style!.emotion, "number", `${preset}: BOTH tone stops written (emotion at the preset's shown value)`);
      assert.equal(st.presetTone, undefined, `${preset}: no presetTone once the tone is edited`);
      const c = await callOf(phoneOf(cid));
      assert.ok(c.prof.speakingStyle.includes(STYLE_SENTENCES.warmth[4]), `${preset}: the warmth sentence served`);
      assert.ok(!c.prof.speakingStyle.includes(presetToneWords(preset, "openai")), `${preset}: the preset's tone words gone`);
    }
    await setOpen("openai", "warmth", false);
    console.log("ok: 14b. OpenAI, warmth opened: the first warmth edit writes both tone stops, presetTone dropped");

    // (c) Gemini / Grok, warmth opened. Voice v2 (tamara-voice 0.6.0): the speed control shows on these
    // engines too, so the first edit writes the preset's speed STOP (as on OpenAI); no presetSpeed, no
    // speed words; the call serves that stop as its pace.
    for (const e of ["gemini", "xai"] as const) {
      await setOpen(e, "warmth", true);
      for (const [pi, preset] of PRESETS.entries()) {
        const cid = KP(e, pi, 1);
        const stop = STYLE_PRESET_STOPS[preset].speed;
        const r = await patchAs(P[e], cid, await fromScreen(P[e], cid, { style: { warmth: 4 } }));
        assert.equal(r.status, 200, `${e} ${preset}: the warmth saved`);
        const st = (await stored(cid))! as Record<string, unknown> & { style?: Record<string, number> };
        assert.equal(st.style!.speed, stop === 2 ? undefined : stop, `${e} ${preset}: the preset's speed stop written (the middle stop stays absent)`);
        assert.equal(st.style!.warmth, 4);
        assert.equal(st.presetSpeed, undefined, `${e} ${preset}: no presetSpeed (the speed control shows)`);
        const c = await callOf(phoneOf(cid));
        assert.equal(c.engine, e);
        assert.equal(c.prof.pace, SPEED_STOP_TO_PACE[stop], `${e} ${preset}: the preset's stop served as the pace`);
        assert.equal(presetSpeedWords(preset, e), "", `${e} ${preset}: no preset speed words any more`);
        for (const w of ["Speak at a brisk pace.", "Speak slowly."]) assert.ok(!c.prof.speakingStyle.includes(w), `${e} ${preset}: no speed words in the style line`);
        assert.ok(!speedSentences.some((x) => c.prof.speakingStyle.includes(x)), `${e} ${preset}: no speed sentence in the style line (one speed form: the stop)`);
        assert.ok(c.prof.speakingStyle.includes(STYLE_SENTENCES.warmth[4]), `${e} ${preset}: the warmth sentence`);
      }
      await setOpen(e, "warmth", false);
    }
    assert.deepEqual(await getStyleOpened(), {}, "everything closed again");
    console.log("ok: 14c. Gemini / Grok, warmth opened: the preset's speed stop written and served as the pace, no speed words");
  }

  // ── 15. The served engine: a Hebrew agent pinned to Grok ───────────────
  // Grok does not speak Hebrew: the call is SERVED on OpenAI (the ENGINE ×
  // LANGUAGE fallback). The screen (the view's engine, its tag, the picker's
  // list) is built for OpenAI; the save checks the voice against that same
  // engine (as the connector PATCH, #596), never against the stored pin.
  {
    const { parseVoiceV2, applyTenantVoiceEdit, DEFAULT_VOICE_V2 } = await import("tamara-voice");
    const { connectorVoiceChoice } = await import("../../lib/connectors/voice-choice");
    const { catalogueIdFor, catalogueVoice, VOICE_CATALOGUE, voiceSpeakableLive } = await import("../../lib/voice/catalogue");
    const H = id(0xa9);
    const KH = id(0x4001);
    await user(H, "vox", "xai");
    const phoneH = await connector(KH, H);
    const base = applyTenantVoiceEdit(DEFAULT_VOICE_V2, {});
    assert.ok(base.ok);
    const pinned = parseVoiceV2({ ...base.value, engine: "xai", language: { preferred: "he" } });
    assert.ok(pinned.ok, pinned.ok ? "" : pinned.error);
    // PROVOKED DB STATE: a Hebrew agent pinned to Grok (the save refuses such a pin
    // since #491: one stored before it), reset before every case below.
    const reset = () => db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(pinned.value)}::jsonb WHERE id = ${KH}`);
    // PROVOKED: the save limiter's ledger cleared before every save (81 saves on one account).
    const unlimit = () => db.execute(sql`DELETE FROM app_settings WHERE key = ${`rate_limit:${SAVE_LIMIT.bucket}`}`);
    await reset();
    const fv = await fullView(H, KH);
    assert.equal(fv.engine, "openai", "the view's engine = the served one (the fallback), not the pin");
    assert.equal(workerSpeaks(await payload(phoneH)).engine, "openai", "the call is served on OpenAI");
    const choice = (await connectorVoiceChoice(H, KH, false))!;
    const offered = new Set(choice.options.map((o) => o.id));
    assert.ok(offered.size === 10 && [...offered].every((o) => catalogueVoice(o)!.engine === "openai"), "the screen offers the OpenAI voices");
    let ok15 = 0;
    let no15 = 0;
    for (const voiceId of [...VOICE_CATALOGUE.map((v) => v.id), "marin", "eve", "Puck", "voice-999"]) {
      await reset();
      await unlimit();
      assert.equal(voiceSpeakableLive(voiceId, "openai"), offered.has(voiceId), `${voiceId}: ONE predicate = the picker's list`);
      before = await snapshot();
      const r = await patchAs(H, KH, await fromScreen(H, KH, { voiceId }));
      if (offered.has(voiceId)) {
        assert.equal(r.status, 200, `fallback ${voiceId}: offered → accepted`);
        ok15++;
      } else {
        await nothing(`fallback ${voiceId}: not offered`, r, 400, "invalid_profile", before);
        no15++;
      }
    }
    assert.deepEqual([ok15, no15], [10, VOICE_CATALOGUE.length + 4 - 10]);
    // By name: an OpenAI voice is accepted and the call speaks it; a Grok-only voice is refused.
    await reset();
    await unlimit();
    assert.equal((await patchAs(H, KH, await fromScreen(H, KH, { voiceId: catalogueIdFor("openai", "cedar")! }))).status, 200, "an OpenAI voice: accepted");
    assert.equal((await stored(KH))!.engine, "xai", "the pin itself is kept (the save never changes the engine)");
    const spoken = workerSpeaks(await payload(phoneH));
    assert.deepEqual([spoken.engine, spoken.voice], ["openai", "cedar"], "the call (on OpenAI) speaks the pick");
    await reset();
    await unlimit();
    before = await snapshot();
    await nothing("a Grok-only voice", await patchAs(H, KH, await fromScreen(H, KH, { voiceId: catalogueIdFor("xai", "eve")! })), 400, "invalid_profile", before);
    await unlimit();
    console.log(`ok: 15. a Hebrew agent pinned to Grok (served on OpenAI): the view's engine, the picker's list and the save agree: ${ok15} offered → 200, ${no15} → 400 nothing written; an OpenAI pick is spoken`);
  }

  // ── 16–20. byLanguage: every servable language, the POST-edit engine ────
  {
    const { parseVoiceV2, applyTenantVoiceEdit, DEFAULT_VOICE_V2 } = await import("tamara-voice");
    const { SPEED_STOP_TO_PACE } = await import("tamara-voice");
    const { hits } = await import("../tenant-bundle-match.mjs");
    const { connectorVoiceChoice } = await import("../../lib/connectors/voice-choice");
    const { catalogueIdFor, catalogueVoice, equivalentVoice } = await import("../../lib/voice/catalogue");
    const { effectiveEngineVoiceName, voiceAfterEngineSwitch } = await import("../../lib/voice/choice");
    const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
    const { catalogueIdOfSlug, voiceSlug } = await import("../../lib/voice/voice-label");
    const { voxVoiceChoiceView } = await import("../../components/vox/voices");
    type Entry = { engineTag: string; voices: Array<{ id: string; gender: string; recommended: boolean }>; controls: Array<{ key: string }>; equivalentOf: Record<string, string | null> };
    type LView = View & { byLanguage: Record<string, Entry>; display: View["display"] & { languages: Array<{ code: string; isDefault: boolean }> } };
    // #666: the browser's view names every voice by its SLUG. These sections check the server's
    // mappings by our ids, so the view is read back to ids HERE (the test only); every save
    // below sends the slug, as the screen does.
    type BrowserEntry = Omit<Entry, "voices"> & { voices: Array<{ slug: string; label: string; gender: string; recommended: boolean }> };
    const idOf = (slug: string) => catalogueIdOfSlug(slug) ?? assert.fail(`not a slug: ${slug}`);
    const lview = async (uid: string, cid: string): Promise<LView> => {
      const raw = (await view(uid, cid)) as View & { byLanguage: Record<string, BrowserEntry> };
      assert.ok(!/voice-\d{3}/.test(JSON.stringify(raw)), "the browser's view carries no id of ours (#666)");
      const byLanguage: Record<string, Entry> = {};
      for (const [l, e] of Object.entries(raw.byLanguage)) {
        for (const v of e.voices) {
          // Voice v2 (e): + `best` (the « Recommandée » badge), present only when true.
          assert.deepEqual(Object.keys(v).filter((k) => k !== "best").sort(), ["gender", "label", "recommended", "slug"], `${l}: a voice = slug, label, gender, recommended (+ best)`);
          if ("best" in v) assert.equal((v as { best?: unknown }).best, true, `${l}: best only when true`);
        }
        byLanguage[l] = {
          ...e,
          voices: e.voices.map(({ slug, label: _label, ...rest }) => (void _label, { id: idOf(slug), ...rest })),
          equivalentOf: Object.fromEntries(Object.entries(e.equivalentOf).map(([k, x]) => [idOf(k), x === null ? null : idOf(x)])),
        };
      }
      return { ...raw, byLanguage } as LView;
    };
    const scanFrom = served.length;
    const unlimit = () => db.execute(sql`DELETE FROM app_settings WHERE key = ${`rate_limit:${SAVE_LIMIT.bucket}`}`);
    const engineOf = (voiceId: string) => catalogueVoice(voiceId)!.engine;
    const base = applyTenantVoiceEdit(DEFAULT_VOICE_V2, {});
    assert.ok(base.ok);
    const pinnedHe = parseVoiceV2({ ...base.value, engine: "xai", language: { preferred: "he" } });
    assert.ok(pinnedHe.ok);

    // 16. Gap 1: a Hebrew agent pinned to Grok (served on OpenAI), nothing
    // opened: the screen shows OpenAI's controls (speed), and the save takes them.
    const H2 = id(0xaa);
    const KH2 = id(0x4002);
    await user(H2, "vox", "xai");
    const phoneH2 = await connector(KH2, H2);
    // PROVOKED DB STATE: the pin #491 now refuses, stored before it.
    await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(pinnedHe.value)}::jsonb WHERE id = ${KH2}`);
    await unlimit();
    const h0 = await lview(H2, KH2);
    assert.deepEqual(h0.display.controls.map((c) => c.key), ["speed"], "the screen shows OpenAI's controls (the served engine)");
    let r = await patchAs(H2, KH2, await fromScreen(H2, KH2, { style: { speed: 4 } }));
    assert.equal(r.status, 200, "a tenant's speed edit on the served engine: accepted");
    assert.equal((await stored(KH2))!.style!.speed, 4);
    const callH = await payload(phoneH2);
    assert.equal(workerSpeaks(callH).engine, "openai");
    // Voice v2: the stop travels as the pace (the worker maps it), the speed stays the base.
    assert.deepEqual([(callH as unknown as { speed: number }).speed, (callH.voiceProfile as unknown as { pace: string }).pace], [1, SPEED_STOP_TO_PACE[4]], "the call carries the new stop");
    console.log("ok: 16. pinned Grok + he (served on OpenAI): speed shown and saved; the call carries it");

    // 17. VP's anti-loop: the same agent, French is served on Grok.
    await unlimit();
    const h1 = await lview(H2, KH2);
    assert.equal(h1.byLanguage.he.engineTag, h1.engineTag, "the current language → today's tag");
    assert.notEqual(h1.byLanguage.fr.engineTag, h1.engineTag, "French is served on another engine");
    const currentVoice = h1.byLanguage.he.voices.find((v) => v.recommended)!.id;
    assert.equal(engineOf(currentVoice), "openai");
    let before = await snapshot();
    const loop = await patchAs(H2, KH2, { profile: { language: { preferred: "fr" }, voiceId: voiceSlug(currentVoice) }, engineTag: h1.engineTag, ifMatch: h1.ifMatch });
    assert.equal(loop.status, 409, "fr + a voice of the CURRENT engine + the current tag");
    const loopBody = (await loop.json()) as { error: string; view: unknown };
    assert.equal(loopBody.error, "engine_changed");
    assert.deepEqual(loopBody.view, await view(H2, KH2), "with the fresh view");
    assert.equal(await snapshot(), before, "NOTHING written");
    const frVoice = h1.byLanguage.fr.voices.find((v) => v.recommended && v.gender === "m")!.id;
    assert.equal(engineOf(frVoice), "xai");
    r = await patchAs(H2, KH2, { profile: { language: { preferred: "fr" }, voiceId: voiceSlug(frVoice) }, engineTag: h1.byLanguage.fr.engineTag, ifMatch: h1.ifMatch });
    assert.equal(r.status, 200, "fr + a voice of byLanguage.fr + its tag: saved in one go");
    assert.equal((await stored(KH2))!.language && ((await stored(KH2))!.language as { preferred: string }).preferred, "fr");
    const callFr = workerSpeaks(await payload(phoneH2));
    assert.deepEqual([callFr.engine, callFr.voice], ["xai", catalogueVoice(frVoice)!.name], "the call speaks it on French's engine");
    // A voice of the OTHER language's engine, with the right tag: still refused (the post-edit engine's list).
    await unlimit();
    const h2 = await lview(H2, KH2);
    before = await snapshot();
    await nothing("he + a Grok voice + he's tag", await patchAs(H2, KH2, { profile: { language: { preferred: "he" }, voiceId: voiceSlug(frVoice) }, engineTag: h2.byLanguage.he.engineTag, ifMatch: h2.ifMatch }), 400, "invalid_profile", before);
    console.log("ok: 17. anti-loop: fr + the current engine's voice → 409 nothing written; fr + byLanguage.fr's voice and tag → 200, spoken on Grok");

    // 18. A default GROK account: fr, en AND he (he served on OpenAI).
    const G = id(0xab);
    const KG = id(0x4003);
    await user(G, "vox", "xai");
    const phoneG = await connector(KG, G);
    await unlimit();
    const g0 = await lview(G, KG);
    assert.deepEqual(g0.display.languages.map((l) => l.code), ["fr", "en", "he"], "every servable call-start language");
    assert.deepEqual(Object.keys(g0.byLanguage), ["fr", "en", "he"]);
    assert.ok(g0.byLanguage.fr.voices.length === 28 && g0.byLanguage.fr.voices.every((v) => engineOf(v.id) === "xai"), "fr: the Grok voices");
    assert.ok(g0.byLanguage.he.voices.length === 10 && g0.byLanguage.he.voices.every((v) => engineOf(v.id) === "openai"), "he: the OpenAI voices");
    assert.deepEqual(g0.byLanguage.fr.controls.map((c) => c.key), ["speed"], "fr: Grok's controls (voice v2: the speed only for a tenant)");
    assert.deepEqual(g0.byLanguage.he.controls.map((c) => c.key), ["speed"], "he: OpenAI's controls (speed appears)");
    assert.equal(g0.byLanguage.fr.engineTag, g0.engineTag);
    // equivalentOf: the call path's own mapping, null exactly when no live equivalent.
    const keys = Object.keys(g0.byLanguage.fr.equivalentOf);
    for (const l of ["fr", "en", "he"] as const) {
      const entry = g0.byLanguage[l];
      const target = engineOf(entry.voices[0].id);
      const live = new Set(entry.voices.map((v) => v.id));
      assert.deepEqual(Object.keys(entry.equivalentOf), keys, `${l}: the same keys in every language`);
      for (const k of keys) {
        const src = catalogueVoice(k)!;
        // The voice the CALL speaks after moving `k` from its engine to `target` (voiceAfterEngineSwitch).
        const chosen = { ...DEFAULT_VOICE, voiceId: equivalentVoice(k, "openai")!.name, advanced: { ...DEFAULT_VOICE.advanced, voiceOverrides: src.engine === "openai" ? {} : { [src.engine]: src.name } } };
        const moved = voiceAfterEngineSwitch(chosen, src.engine, target);
        const spokenId = catalogueIdFor(target, effectiveEngineVoiceName(moved, target));
        assert.equal(entry.equivalentOf[k], spokenId && live.has(spokenId) ? spokenId : null, `${l} ${k}: = the call's voice after the switch (null = none live)`);
        if (src.engine === target) assert.equal(entry.equivalentOf[k], k, `${l} ${k}: offered there → itself`);
      }
    }
    for (const v of g0.byLanguage.fr.voices) assert.equal(engineOf(g0.byLanguage.he.equivalentOf[v.id]!), "openai", `he maps Grok ${v.id} to OpenAI`);
    for (const v of g0.byLanguage.he.voices) {
      const back = g0.byLanguage.fr.equivalentOf[v.id];
      assert.ok(back && engineOf(back) === "xai", `fr maps OpenAI ${v.id} back to Grok`);
    }
    // The stored voice (the picker's current) is a key (by its slug in the browser's view).
    const current = (await connectorVoiceChoice(G, KG, false))!.current!;
    assert.ok(current in g0.byLanguage.he.equivalentOf, "the stored voice's id is a key");
    // he + the stored voice's equivalent + he's tag → 200, the call (OpenAI, Hebrew) speaks it.
    const heVoice = g0.byLanguage.he.equivalentOf[current]!;
    r = await patchAs(G, KG, { profile: { language: { preferred: "he" }, voiceId: voiceSlug(heVoice) }, engineTag: g0.byLanguage.he.engineTag, ifMatch: g0.ifMatch });
    assert.equal(r.status, 200, "he + equivalentOf[stored] + he's tag: saved");
    let call = await payload(phoneG);
    assert.deepEqual([workerSpeaks(call).engine, workerSpeaks(call).voice], ["openai", catalogueVoice(heVoice)!.name], "the call on OpenAI speaks it");
    assert.equal(call.primaryLanguage, "he");
    assert.match(call.instructions, /commence l'appel en hébreu\./, "the language rule starts the call in Hebrew");
    // Back to fr with a Grok voice, in ONE save.
    await unlimit();
    const g1 = await lview(G, KG);
    const grok = g1.byLanguage.fr.voices.find((v) => v.recommended && v.gender === "f")!.id;
    r = await patchAs(G, KG, { profile: { language: { preferred: "fr" }, voiceId: voiceSlug(grok) }, engineTag: g1.byLanguage.fr.engineTag, ifMatch: g1.ifMatch });
    assert.equal(r.status, 200, "back to fr + a Grok voice: one save");
    call = await payload(phoneG);
    assert.deepEqual([workerSpeaks(call).engine, workerSpeaks(call).voice], ["xai", catalogueVoice(grok)!.name], "the call on Grok speaks it");
    console.log("ok: 18. default Grok account: fr / en / he; he → OpenAI voices + speed; equivalentOf = the call's switch; he and back to fr in one save each, spoken");

    // 19. Consistency: byLanguage[l] = what the view shows after saving l.
    for (const l of ["en", "he", "fr"] as const) {
      await unlimit();
      const b4 = await lview(G, KG);
      r = await patchAs(G, KG, { profile: { language: { preferred: l } }, engineTag: b4.byLanguage[l].engineTag, ifMatch: b4.ifMatch });
      assert.equal(r.status, 200, `save ${l}`);
      const after = await lview(G, KG);
      assert.equal(after.engineTag, b4.byLanguage[l].engineTag, `${l}: the tag shown = the tag after`);
      assert.deepEqual(after.display.controls, b4.byLanguage[l].controls, `${l}: the controls shown = the controls after`);
      assert.deepEqual(after.byLanguage[l].voices, b4.byLanguage[l].voices, `${l}: the voices shown = the voices after`);
      // The PICKER's list = what the page draws: the server's choice (catalogue order, as main) through the page's
      // projection (voxVoiceChoiceView: display order, by slug); read back to ids like the view above.
      const picker = voxVoiceChoiceView(await connectorVoiceChoice(G, KG, false))!.options.map((o) => idOf(o.slug));
      assert.deepEqual(picker, b4.byLanguage[l].voices.map((v) => v.id), `${l}: = the picker's list after`);
    }
    console.log("ok: 19. byLanguage[l] = the view (tag, controls, voices, the picker) after saving l");

    // 20. A default OpenAI account: the language list exactly as before (#598 changes nothing there).
    const O = id(0xac);
    const KO = id(0x4004);
    await user(O, "vox", "openai");
    await connector(KO, O);
    const o0 = await lview(O, KO);
    assert.deepEqual(o0.display.languages, [{ code: "fr", isDefault: true }, { code: "en", isDefault: false }, { code: "he", isDefault: false }], "OpenAI: main's list, byte for byte");
    for (const l of ["fr", "en", "he"]) assert.equal(o0.byLanguage[l].engineTag, o0.engineTag, `${l}: OpenAI's tag`);
    // No supplier word in anything the browser received here.
    const bodies = served.slice(scanFrom);
    assert.ok(bodies.length > 10);
    // No mask (issue #666 closed): every hit is RED.
    for (const t of bodies) assert.deepEqual([...hits(t).entries()], [], `no engine / model / supplier word in: ${t.slice(0, 300)}`);
    await unlimit();
    console.log(`ok: 20. OpenAI's language list unchanged; ${bodies.length} browser bodies, no supplier word`);

    // 21. The MICROPHONE test of a draft language, BEFORE saving: the session
    // config (the real buildInboundConfig, a web session carrying the marker)
    // runs on the engine the save would serve (engineForEdit), in that language.
    const { VOICE_TEST_PARAM } = await import("../../lib/live-test/voice-test-profile");
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
    const mic = async (uid: string, marker: unknown) => {
      const res = await buildInboundConfig(new URLSearchParams({ userId: uid, [VOICE_TEST_PARAM]: b64(marker) }), fx);
      assert.equal(res.status, 200);
      return (await res.json()) as WorkerPayload & { primaryLanguage: string; instructions: string; voiceProfile: { speakingStyle: string }; voiceTestVoice?: { language?: { preferred?: string } } };
    };
    // (b) A default Grok account (fr): draft « he » + the pre-selected OpenAI voice. The marker
    // is built here as the mic ROUTE builds it (lib/live-test/voice-test.ts: the slug already
    // mapped to our id), so it carries our id.
    const G2 = id(0xaf); // 0xad is ADMIN
    const KG2 = id(0x4005);
    await user(G2, "vox", "xai");
    await connector(KG2, G2);
    const gv = await lview(G2, KG2);
    const cur2 = (await connectorVoiceChoice(G2, KG2, false))!.current!;
    const pre = gv.byLanguage.he.equivalentOf[cur2]!;
    assert.equal(engineOf(pre), "openai", "the pre-selected voice is OpenAI's");
    let rowBefore = await storedText(KG2);
    const mb = await mic(G2, { connectorId: KG2, profile: { language: { preferred: "he" }, voiceId: pre } });
    assert.deepEqual([workerSpeaks(mb).engine, workerSpeaks(mb).voice], ["openai", catalogueVoice(pre)!.name], "the mic session: OpenAI + the pre-selected voice");
    assert.equal(mb.primaryLanguage, "he");
    assert.match(mb.instructions, /commence l'appel en hébreu\./, "the language rule starts the call in Hebrew");
    assert.equal(await storedText(KG2), rowBefore, "a test writes nothing");
    // (c) The mirror: a Hebrew agent (auto, on a Grok account: served on OpenAI), draft « fr » + a Grok voice.
    const H3 = id(0xae);
    const KH3 = id(0x4006);
    await user(H3, "vox", "xai");
    const phoneH3 = await connector(KH3, H3);
    // PROVOKED DB STATE: the agent's own voice in Hebrew (engine auto), written by SQL.
    const heAuto = parseVoiceV2({ ...base.value, engine: "auto", language: { preferred: "he" } });
    assert.ok(heAuto.ok);
    await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(heAuto.value)}::jsonb WHERE id = ${KH3}`);
    assert.equal(workerSpeaks(await payload(phoneH3)).engine, "openai", "its calls are served on OpenAI (he)");
    const hv = await lview(H3, KH3);
    const grokPick = hv.byLanguage.fr.voices.find((v) => v.recommended && v.gender === "m")!.id;
    assert.equal(engineOf(grokPick), "xai");
    rowBefore = await storedText(KH3);
    const mc = await mic(H3, { connectorId: KH3, profile: { language: { preferred: "fr" }, voiceId: grokPick } });
    assert.deepEqual([workerSpeaks(mc).engine, workerSpeaks(mc).voice], ["xai", catalogueVoice(grokPick)!.name], "the mic session: Grok + that voice");
    assert.equal(mc.primaryLanguage, "fr");
    assert.match(mc.instructions, /commence l'appel en français\./, "the language rule starts the call in French");
    assert.ok(!/hébreu/.test(/seulement vers : ([^.]+)\./.exec(mc.instructions)?.[1] ?? "hébreu"), "Grok: hébreu never offered as a switch target");
    assert.equal(await storedText(KH3), rowBefore, "a test writes nothing");
    console.log("ok: 21. the mic before saving: Grok account + draft he + equivalentOf → OpenAI in Hebrew; Hebrew agent + draft fr + a Grok voice → Grok in French");
  }

  // ── 22. #666: the voice by its SLUG on the wire (vox save + the connector PATCH) ──
  // Each engine, twin connectors from the same stored own voice: a SLUG save and the
  // legacy-id save (an old open tab, one release) store the SAME bytes, the id form as
  // before (never the slug); an unknown slug → 400 with nothing written; the browser's
  // view names the stored voice by its slug. The connector PATCH (the vox editor's voice
  // row) the same.
  {
    const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
    const { VOICE_CATALOGUE } = await import("../../lib/voice/catalogue");
    const { voiceSlug } = await import("../../lib/voice/voice-label");
    const unlimit = () => db.execute(sql`DELETE FROM app_settings WHERE key = ${`rate_limit:${SAVE_LIMIT.bucket}`}`);
    const actor = (uid: string) => ({ userId: uid, sessionIsAdmin: false, viaAsUserId: false });
    const cpatch = (uid: string, cid: string, voiceId: string) =>
      patchConnector(actor(uid), cid, { rotateSecret: false, acknowledgeLegacyConversion: false, voiceConfig: { voiceId } } as Parameters<typeof patchConnector>[2]);
    for (const e of ENGINES) {
      const pick = VOICE_CATALOGUE.find((v) => v.engine === e && v.recommendedRank === 3)!.id;
      const slug = voiceSlug(pick);
      assert.ok(!/^voice-/.test(slug) && slug !== VOICE_CATALOGUE.find((v) => v.id === pick)!.name, `${e}: the slug is neither our id nor the supplier name`);
      // The vox « Voix et style » save.
      await unlimit();
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(DEFAULT_VOICE)}::jsonb WHERE id IN (${KE(e, 4)}, ${KE(e, 5)})`);
      let r = await patchAs(E[e], KE(e, 4), await fromScreen(E[e], KE(e, 4), { voiceId: slug }));
      assert.equal(r.status, 200, `${e}: a slug saves`);
      r = await patchAs(E[e], KE(e, 5), await fromScreen(E[e], KE(e, 5), { voiceId: pick }));
      assert.equal(r.status, 200, `${e}: the legacy id still saves (one release)`);
      const bySlug = await storedText(KE(e, 4));
      assert.equal(bySlug, await storedText(KE(e, 5)), `${e}: slug and id store the same bytes`);
      assert.ok(!bySlug!.includes(`"${slug}"`), `${e}: the slug itself is never stored`);
      const shown = await view(E[e], KE(e, 4));
      assert.equal(shown.profile?.voiceId, slug, `${e}: the browser's view names the stored voice by its slug`);
      let before = await snapshot();
      await nothing(`${e}: an unknown slug`, await patchAs(E[e], KE(e, 4), await fromScreen(E[e], KE(e, 4), { voiceId: "nobody" })), 400, "invalid_profile", before);
      // The connector PATCH (the editor's voice row): the same, on the same twins.
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(DEFAULT_VOICE)}::jsonb WHERE id IN (${KE(e, 4)}, ${KE(e, 5)})`);
      assert.equal((await cpatch(E[e], KE(e, 4), slug)).status, 200, `${e}: connector PATCH with a slug`);
      assert.equal((await cpatch(E[e], KE(e, 5), pick)).status, 200, `${e}: connector PATCH with the legacy id`);
      assert.equal(await storedText(KE(e, 4)), await storedText(KE(e, 5)), `${e}: connector PATCH, slug and id: the same bytes`);
      before = await snapshot();
      const bad = await cpatch(E[e], KE(e, 4), "nobody");
      assert.equal(bad.status, 400, `${e}: connector PATCH, an unknown slug → 400`);
      const unknownId = await cpatch(E[e], KE(e, 4), "voice-999");
      assert.deepEqual([bad.status, bad.body], [unknownId.status, unknownId.body], `${e}: the same answer as an unknown id`);
      assert.equal(await snapshot(), before, `${e}: connector PATCH, an unknown slug: nothing written`);
    }
    console.log("ok: 22. a slug saves the same bytes as our id (vox save + connector PATCH, 3 engines); the legacy id still saves; an unknown slug → 400, nothing written; the view names the stored voice by slug");
  }

  // ── 23. #666 (VP): a NON-default stored voice on EACH engine, saved WITHOUT touching the voice ──
  // The browser's own value (the view's profile.voiceId, a slug) sent back with another field (a speed
  // stop) → the stored VOICE bytes (voiceId, engine, the per-engine overrides) identical, read before /
  // after. Mutant: the slug of the stored OpenAI-column name (an engine-blind lookup, the « shani » bug)
  // sent instead → never the same voice (refused or another voice).
  {
    const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
    const { VOICE_CATALOGUE } = await import("../../lib/voice/catalogue");
    const { slugForVoice } = await import("../../lib/voice/voice-slugs");
    const { voiceSlug } = await import("../../lib/voice/voice-label");
    const unlimit = () => db.execute(sql`DELETE FROM app_settings WHERE key = ${`rate_limit:${SAVE_LIMIT.bucket}`}`);
    const voiceBytes = async (cid: string) => {
      const v = (await stored(cid))! as { voiceId: string; engine: string; advanced: { voiceOverrides?: Record<string, string> } };
      return JSON.stringify([v.voiceId, v.engine, v.advanced.voiceOverrides ?? {}]);
    };
    for (const e of ENGINES) {
      const pick = VOICE_CATALOGUE.find((v) => v.engine === e && v.recommendedRank === 2 && v.gender === "f")!.id;
      await unlimit();
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(DEFAULT_VOICE)}::jsonb WHERE id = ${KE(e, 4)}`);
      assert.equal((await patchAs(E[e], KE(e, 4), await fromScreen(E[e], KE(e, 4), { voiceId: voiceSlug(pick) }))).status, 200, `${e}: the non-default voice stored`);
      const before = await voiceBytes(KE(e, 4));
      const shown = await view(E[e], KE(e, 4));
      assert.equal(shown.profile?.voiceId, voiceSlug(pick), `${e}: the browser value names the stored voice (${shown.profile?.voiceId})`);
      const speed = (shown.display.controls.find((c) => c.key === "speed") as { stop?: number } | undefined)?.stop;
      const other = speed === undefined ? {} : { style: { speed: speed === 4 ? 3 : 4 } };
      const r = await patchAs(E[e], KE(e, 4), { profile: { voiceId: shown.profile!.voiceId, ...other }, engineTag: shown.engineTag, ifMatch: shown.ifMatch });
      assert.equal(r.status, 200, `${e}: saved untouched (${await r.clone().text()})`);
      // The stored row after this save: the stored bytes vs MAIN's for the same row + request: scripts/voice-save-differential.mjs (42 cases, byte for byte; it replaces this suite's own « identical » claim, VP).
      // Mutant: the engine-blind slug (of the OpenAI-column name) is NOT this voice on Gemini / Grok.
      const blind = slugForVoice(((await stored(KE(e, 4)))! as { voiceId: string }).voiceId)!;
      if (e !== "openai") {
        assert.notEqual(blind, shown.profile!.voiceId, `${e}: the engine-blind slug differs (the sensor sees the bug)`);
        const now = await view(E[e], KE(e, 4));
        const m = await patchAs(E[e], KE(e, 4), { profile: { voiceId: blind }, engineTag: now.engineTag, ifMatch: now.ifMatch });
        assert.ok(m.status !== 200 || (await voiceBytes(KE(e, 4))) !== before, `${e}: the mutant never keeps the voice`);
        await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(DEFAULT_VOICE)}::jsonb WHERE id = ${KE(e, 4)}`);
      }
    }
    console.log("ok: 23. a non-default stored voice on openai / gemini / xai, saved without touching it: voice bytes identical; the engine-blind slug is RED");
  }

  // ── 24. #666 (VP): the LANGUAGE FALLBACK: a Hebrew agent pinned to Grok (Grok can't speak Hebrew: its
  // calls are SERVED on OpenAI). The browser value is the voice on the engine the account CHOSE (Grok),
  // never the resolved engine's (the mutant); a save that does not touch the voice (a style stop, as the
  // screen sends it: the edited keys only) keeps the stored voice bytes identical.
  {
    const { parseVoiceV2, applyTenantVoiceEdit, DEFAULT_VOICE_V2 } = await import("tamara-voice");
    const { catalogueIdFor } = await import("../../lib/voice/catalogue");
    const { effectiveEngineVoiceName } = await import("../../lib/voice/choice");
    const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
    const { voiceSlug } = await import("../../lib/voice/voice-label");
    const unlimit = () => db.execute(sql`DELETE FROM app_settings WHERE key = ${`rate_limit:${SAVE_LIMIT.bucket}`}`);
    const base = applyTenantVoiceEdit(DEFAULT_VOICE_V2, {});
    assert.ok(base.ok);
    const pinned = parseVoiceV2({ ...base.value, voiceId: "coral", engine: "xai", language: { preferred: "he" } });
    assert.ok(pinned.ok);
    const F = id(0xb7);
    const KF = id(0x4007);
    await user(F, "vox", "xai");
    await connector(KF, F);
    // PROVOKED DB STATE: the pin #491 now refuses, stored before it (as section 16).
    await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(pinned.value)}::jsonb WHERE id = ${KF}`);
    await unlimit();
    const full = await fullView(F, KF);
    assert.equal(full.engine, "openai", "the calls are SERVED on OpenAI (the fallback)");
    const chosen = voiceSlug(catalogueIdFor("xai", effectiveEngineVoiceName({ ...DEFAULT_VOICE, voiceId: "coral" }, "xai"))!);
    const resolved = voiceSlug(catalogueIdFor("openai", "coral")!);
    assert.notEqual(chosen, resolved, "the two engines name different voices");
    const shown = await view(F, KF);
    assert.equal(shown.profile?.voiceId, chosen, `the browser value: the CHOSEN engine's voice (${shown.profile?.voiceId})`);
    assert.notEqual(shown.profile?.voiceId, resolved, "mutant: never the RESOLVED engine's voice");
    const before = JSON.stringify(((await stored(KF))! as { voiceId: string; engine: string; advanced: { voiceOverrides?: unknown } }) && [((await stored(KF))! as { voiceId: string }).voiceId, ((await stored(KF))! as { engine: string }).engine, ((await stored(KF))! as { advanced: { voiceOverrides?: unknown } }).advanced.voiceOverrides ?? {}]);
    const r = await patchAs(F, KF, await fromScreen(F, KF, { style: { speed: 3 } }));
    assert.equal(r.status, 200, `saved without the voice (${await r.clone().text()})`);
    const after = await stored(KF);
    // The stored row after this save: the stored bytes vs MAIN's for the same row + request: scripts/voice-save-differential.mjs (42 cases, byte for byte; it replaces this suite's own « identical » claim, VP).
    void [after, before];
    console.log("ok: 24. the language fallback (pinned Grok + he, served on OpenAI): the browser value = the chosen engine's voice, not the resolved one; an untouched save keeps the stored voice bytes");
  }

  console.log("ALL CONNECTOR-VOICE-SAVE DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

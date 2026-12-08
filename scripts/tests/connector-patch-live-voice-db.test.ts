// The connector PATCH and create refuse a voice the call can't speak live,
// through THE predicate the picker and the « Voix et style » save use
// (lib/voice/catalogue.ts voiceSpeakableLive), on the engine the connector's
// calls run on (lib/connectors/voice-choice.ts connectorCallEngine: the
// engine override and the ENGINE × LANGUAGE fallback included). Against a
// THROWAWAY Postgres, through the REAL createConnector / patchConnector:
//   1. PATCH, offered ⇔ accepted: every catalogue id + raw engine names ×
//      an OpenAI / Gemini / Grok account (en) + a Grok account in Hebrew (its
//      calls fall back to OpenAI): a voice the connector's picker offers
//      (connectorVoiceChoice, the real one) → 200, stored exactly as main's
//      voice step stores it (connectorVoiceToStore, jsonb equality); any
//      other → 400 invalid_voice_config, the row byte-identical;
//   2. the named cases: voice-109 (fable, not available live), a Gemini
//      voice on an OpenAI account, raw engine names, OpenAI ids on the
//      Hebrew Grok account (accepted: its calls run on OpenAI);
//   3. create, offered ⇔ accepted: the same sweep through createConnector
//      (the wizard's list, accountVoiceChoice); refused → no row;
//   4. admins: the same refusal (the call still can't speak it); an admin's
//      engine pin is the engine checked;
//   5. never block unrelated edits: a connector whose STORED voice is no
//      longer live (fable, PROVOKED DB STATE written by SQL) is renamed,
//      re-addressed, re-moded, switched off / on, its secret rotated, its
//      patience edited, a number attached → all succeed, the voice kept;
//      re-sending that voice is refused; picking a live one is accepted.
// PROVOKED DB STATES (all by SQL, this throwaway database only): the PATCH
// sweep resets the connector's voice_config to its baseline before each case;
// the create sweep soft-deletes each created row (deleted_at) so the next
// create is the account's first; section 5 stores fable directly.
// Plain `npm test` skips it. Run it with:  bash scripts/connector-patch-live-voice-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.com, +1555).

import assert from "node:assert/strict";

const url = process.env.CONNECTOR_PATCH_LIVE_VOICE_DB_TEST_URL;
if (!url) {
  console.log("skip: connector PATCH live voice DB part (no CONNECTOR_PATCH_LIVE_VOICE_DB_TEST_URL — see scripts/connector-patch-live-voice-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|EMAIL_FROM|TAMARAVOX|SECRETS_KEY|CLIENT_AGENT|PRODUCT_ORDERS/i.test(k))) {
  throw new Error("refusing to run with provider env or product flags set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/connector-patch-live-voice-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CLIENT_AGENT = "all";
// A MOCK sealing key (32 bytes of 0x07), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mocklv";

// Nothing leaves the process.
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;

type Engine = "openai" | "gemini" | "xai";
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const e164 = (n: number) => `+1555${(7100000 + n).toString()}`;
const HOOK = "https://bot.example.com/hook";
const REFUSAL = { error: "invalid_voice_config", fields: ["voiceId: not speakable live"] };
// Raw engine names (never what the picker sends) and unknown ids.
const RAW = ["marin", "cedar", "fable", "Puck", "Sulafat", "eve", "rex", "voice-999", "voice-0", "mock-voice"];

async function main() {
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { attachClaimedNumber, connectorVoiceToStore, createConnector, patchConnector } = await import("../../lib/connectors/write");
  const { accountVoiceChoice, connectorVoiceChoice } = await import("../../lib/connectors/voice-choice");
  const { catalogueIdFor, catalogueVoice, VOICE_CATALOGUE, voiceSpeakableLive } = await import("../../lib/voice/catalogue");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const check = { resolver: async () => [{ address: "93.184.216.34", family: 4 as const }] };
  type Patch = Parameters<typeof patchConnector>[2];
  const P = (p: Partial<Patch>): Patch => ({ rotateSecret: false, acknowledgeLegacyConversion: false, ...p });
  const tenant = (uid: string) => ({ userId: uid, sessionIsAdmin: false, viaAsUserId: false });
  const admin = (uid: string) => ({ userId: uid, sessionIsAdmin: true, viaAsUserId: true });
  const rowText = async (cid: string) => (await rows<{ t: string }>(sql`SELECT row_to_json(c)::text AS t FROM connectors c WHERE id = ${cid}`))[0].t;
  const voiceText = async (cid: string) => (await rows<{ v: string | null }>(sql`SELECT voice_config::text AS v FROM connectors WHERE id = ${cid}`))[0].v;
  const storedEquals = async (cid: string, expected: unknown) =>
    (await rows<{ same: boolean }>(sql`SELECT voice_config = ${JSON.stringify(expected)}::jsonb AS same FROM connectors WHERE id = ${cid}`))[0].same;
  const userRows = async (uid: string) => (await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM connectors WHERE user_id = ${uid}`))[0].n;

  // ── Seed (mock only) ───────────────────────────────────────────────────
  const paidUntil = new Date(Date.now() + 10 * 86400_000).toISOString();
  const tools = JSON.stringify({
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent: { enabled: false, url: "", mode: "lead", secret: null },
  });
  let n = 0;
  const seed = async (uid: string, engine: Engine, lang: string) => {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, subscription_plan, subscription_status, subscription_period, paid_until, email_verified, locale)
      VALUES (${uid}, ${`${uid.slice(-4)}@live-voice.example.test`}, 'x', 'user', 'premium', 'active', 'monthly', ${paidUntil}, true, 'en')`);
    // Creating a connector needs the connect product (409 connect_not_owned).
    await db.execute(sql`UPDATE users SET products = '{"base":"reception_multi","addons":["sales","connect"]}'::jsonb WHERE id = ${uid}`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config, realtime_provider)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', ${lang}, ${tools}::jsonb, ${engine === "openai" ? null : engine})`);
    const [{ id: pid }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${e164(n++)}) RETURNING id`);
    return pid;
  };
  const create = async (uid: string, pid: string | null, voiceConfig?: Record<string, unknown>) => {
    const r = await createConnector(tenant(uid), {
      name: "Mock bot", url: HOOK, mode: "lead", phoneNumberId: pid, enabled: true, acknowledgeLegacyConversion: false,
      ...(voiceConfig ? { voiceConfig } : {}),
    }, check);
    return r;
  };

  // The accounts: [label, account engine, language, the engine the calls run on].
  const ACCOUNTS: Array<[string, Engine, string, Engine]> = [
    ["openai en", "openai", "en", "openai"],
    ["gemini en", "gemini", "en", "gemini"],
    ["xai en", "xai", "en", "xai"],
    ["xai he (falls back to openai)", "xai", "he", "openai"],
  ];
  const IDS = [...VOICE_CATALOGUE.map((v) => v.id), ...RAW];
  const BASELINE = { ...DEFAULT_VOICE };

  // ── 1+2. PATCH: offered ⇔ accepted ────────────────────────────────────
  const patchAcc: Record<string, { uid: string; cid: string }> = {};
  let accepted = 0;
  let refused = 0;
  for (const [i, [label, engine, lang, callEngine]] of ACCOUNTS.entries()) {
    const uid = id(0xd100 + i);
    const pid = await seed(uid, engine, lang);
    const c = await create(uid, pid, undefined);
    assert.equal(c.status, 201, `${label}: seed connector ${JSON.stringify(c.body)}`);
    const cid = (c.body.connector as { id: string }).id;
    patchAcc[label] = { uid, cid };
    const reset = () => db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(BASELINE)}::jsonb WHERE id = ${cid}`);
    await reset();
    const choice = await connectorVoiceChoice(uid, cid, false);
    assert.ok(choice);
    const offered = new Set(choice.options.map((o) => o.id));
    assert.ok(offered.size > 0 && [...offered].every((o) => catalogueVoice(o)!.engine === callEngine), `${label}: the picker offers the ${callEngine} voices`);
    for (const voiceId of IDS) {
      await reset();
      assert.equal(voiceSpeakableLive(voiceId, callEngine), offered.has(voiceId), `${label} ${voiceId}: ONE predicate = the picker's list`);
      const before = await rowText(cid);
      // Main's voice step, computed BEFORE the write: what main stores for this pick.
      const expected = offered.has(voiceId) ? connectorVoiceToStore(BASELINE, { voiceId }, false, undefined, engine) : null;
      const r = await patchConnector(tenant(uid), cid, P({ voiceConfig: { voiceId } }), check);
      if (offered.has(voiceId)) {
        assert.equal(r.status, 200, `${label} ${voiceId}: offered → accepted ${JSON.stringify(r.body)}`);
        assert.ok(await storedEquals(cid, expected), `${label} ${voiceId}: stored exactly as main stores it`);
        accepted++;
      } else {
        assert.deepEqual([r.status, r.body], [400, REFUSAL], `${label} ${voiceId}: not offered → refused`);
        assert.equal(await rowText(cid), before, `${label} ${voiceId}: nothing written`);
        refused++;
      }
    }
  }
  assert.equal(accepted, 10 + 30 + 28 + 10, "every offered voice accepted (OpenAI 10 live, Gemini 30, Grok 28, OpenAI again on the fallback)");
  assert.equal(accepted + refused, IDS.length * ACCOUNTS.length);
  console.log(`ok: 1. PATCH over ${IDS.length} ids × ${ACCOUNTS.length} accounts: ${accepted} offered → accepted (main's bytes), ${refused} not offered → 400, nothing written`);

  // The named cases (each also in the sweep; asserted by name here).
  {
    const named: Array<[string, string, number]> = [
      ["openai en", "voice-109", 400], // fable: not available live
      ["openai en", catalogueIdFor("gemini", "Sulafat")!, 400], // a Gemini voice on an OpenAI account
      ["openai en", "marin", 400], // a raw engine name
      ["gemini en", "Sulafat", 400], // the engine's own raw name
      ["gemini en", "voice-101", 400], // an OpenAI id on a Gemini account
      ["xai he (falls back to openai)", catalogueIdFor("xai", "eve")!, 400], // the account's engine, not the call's
      ["xai he (falls back to openai)", "voice-101", 200], // the call's engine (OpenAI)
      ["gemini en", catalogueIdFor("gemini", "Sulafat")!, 200],
    ];
    for (const [label, voiceId, status] of named) {
      const { uid, cid } = patchAcc[label];
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(BASELINE)}::jsonb WHERE id = ${cid}`);
      const before = await rowText(cid);
      const r = await patchConnector(tenant(uid), cid, P({ voiceConfig: { voiceId } }), check);
      assert.equal(r.status, status, `${label} ${voiceId}: ${status}`);
      if (status === 400) {
        assert.deepEqual(r.body, REFUSAL);
        assert.equal(await rowText(cid), before, `${label} ${voiceId}: nothing written`);
      }
    }
    console.log("ok: 2. voice-109, a Gemini voice on OpenAI, raw names, the account's (not the call's) engine → 400; the call's engine → 200");
  }

  // ── 3. Create: offered ⇔ accepted ─────────────────────────────────────
  {
    let ok = 0;
    let no = 0;
    for (const [i, [label, engine, lang]] of ACCOUNTS.entries()) {
      const uid = id(0xd200 + i);
      await seed(uid, engine, lang);
      const choice = await accountVoiceChoice(uid, false);
      assert.ok(choice);
      const offered = new Set(choice.options.map((o) => o.id));
      for (const voiceId of IDS) {
        const count = await userRows(uid);
        const r = await create(uid, null, { voiceId });
        if (offered.has(voiceId)) {
          assert.equal(r.status, 201, `${label} create ${voiceId}: offered → created ${JSON.stringify(r.body)}`);
          const cid = (r.body.connector as { id: string }).id;
          assert.ok(await storedEquals(cid, connectorVoiceToStore(null, { voiceId }, false, undefined, engine)), `${label} create ${voiceId}: stored as main stores it`);
          // PROVOKED: soft-deleted, so the next create is again the account's first.
          await db.execute(sql`UPDATE connectors SET deleted_at = now() WHERE id = ${cid}`);
          ok++;
        } else {
          assert.deepEqual([r.status, r.body], [400, REFUSAL], `${label} create ${voiceId}: not offered → refused`);
          assert.equal(await userRows(uid), count, `${label} create ${voiceId}: no row`);
          no++;
        }
      }
    }
    assert.equal(ok, 78, "every offered voice creates");
    console.log(`ok: 3. create over ${IDS.length} ids × ${ACCOUNTS.length} accounts: ${ok} offered → 201 (main's bytes), ${no} → 400, no row`);
  }

  // ── 4. Admins: the same refusal; an admin pin is the engine checked ─────
  {
    const { uid, cid } = patchAcc["openai en"];
    const cases: Array<[string, Record<string, unknown>, number]> = [
      ["voice-109", { voiceId: "voice-109" }, 400],
      ["a Gemini voice, not pinned", { voiceId: catalogueIdFor("gemini", "Sulafat")! }, 400],
      ["a raw name", { voiceId: "cedar" }, 400],
      ["pinned Gemini + an OpenAI id", { engine: "gemini", voiceId: "voice-101" }, 400],
      ["pinned Gemini + a Gemini id", { engine: "gemini", voiceId: catalogueIdFor("gemini", "Sulafat")! }, 200],
      ["an OpenAI id", { voiceId: "voice-102" }, 200],
    ];
    for (const [what, voiceConfig, status] of cases) {
      await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(BASELINE)}::jsonb WHERE id = ${cid}`);
      const before = await rowText(cid);
      const expected = status === 200 ? connectorVoiceToStore(BASELINE, voiceConfig, true, undefined, "openai") : null;
      const r = await patchConnector(admin(uid), cid, P({ voiceConfig }), check);
      assert.equal(r.status, status, `admin ${what}: ${JSON.stringify(r.body)}`);
      if (status === 400) {
        assert.deepEqual(r.body, REFUSAL, `admin ${what}`);
        assert.equal(await rowText(cid), before, `admin ${what}: nothing written`);
      } else {
        assert.ok(await storedEquals(cid, expected), `admin ${what}: stored as main stores it`);
      }
    }
    // An admin create with a non-live voice: refused too.
    const cu = id(0xd300);
    await seed(cu, "openai", "en");
    const before = await userRows(cu);
    const r = await createConnector(admin(cu), { name: "Mock bot", url: HOOK, mode: "lead", phoneNumberId: null, enabled: true, acknowledgeLegacyConversion: false, voiceConfig: { voiceId: "voice-109" } }, check);
    assert.deepEqual([r.status, r.body], [400, REFUSAL], "admin create voice-109");
    assert.equal(await userRows(cu), before);
    console.log("ok: 4. admins: voice-109 / another engine's voice / raw name → 400 nothing written; an admin pin is the engine checked");
  }

  // ── 5. Unrelated edits on a connector whose STORED voice is not live ───
  for (const label of ["openai en", "gemini en"]) {
    const { uid, cid } = patchAcc[label];
    // PROVOKED DB STATE: fable (voice-109), a voice no live call can speak.
    const fable = { ...BASELINE, voiceId: "fable" };
    await db.execute(sql`UPDATE connectors SET voice_config = ${JSON.stringify(fable)}::jsonb WHERE id = ${cid}`);
    const stored = await voiceText(cid);
    const edits: Array<[string, Partial<Patch>]> = [
      ["rename", { name: "Mock bot renamed" }],
      ["url", { url: "https://bot2.example.com/hook" }],
      ["mode", { mode: "voice" }],
      ["switch off", { enabled: false }],
      ["switch on", { enabled: true }],
      ["rotate the secret", { rotateSecret: true }],
    ];
    for (const [what, p] of edits) {
      const r = await patchConnector(tenant(uid), cid, P(p), check);
      assert.equal(r.status, 200, `${label} ${what}: never blocked by the stored voice ${JSON.stringify(r.body)}`);
      assert.equal(await voiceText(cid), stored, `${label} ${what}: the voice untouched`);
    }
    // A voice field without a voiceId: not a voice choice, never checked.
    const pat = await patchConnector(tenant(uid), cid, P({ voiceConfig: { patience: 3 } }), check);
    assert.equal(pat.status, 200, `${label} patience: ${JSON.stringify(pat.body)}`);
    const after = JSON.parse((await voiceText(cid))!) as { voiceId: string; patience: number };
    assert.deepEqual([after.voiceId, after.patience], ["fable", 3], `${label} patience: saved, the stored voice kept`);
    // A number change (the claim's attach step).
    const [{ pid }] = await rows<{ pid: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${e164(n++)}) RETURNING id AS pid`);
    await db.execute(sql`UPDATE connectors SET phone_number_id = NULL WHERE id = ${cid}`);
    const voiceBefore = await voiceText(cid);
    assert.equal(await db.transaction((tx) => attachClaimedNumber(tx, { userId: uid, connectorId: cid, phoneNumberId: pid })), true, `${label}: a number attached`);
    assert.equal(await voiceText(cid), voiceBefore, `${label}: number change, the voice untouched`);
    // Re-sending the stored non-live voice: refused; a live pick: accepted.
    const rowBefore = await rowText(cid);
    const resend = await patchConnector(tenant(uid), cid, P({ voiceConfig: { voiceId: "voice-109" } }), check);
    assert.deepEqual([resend.status, resend.body], [400, REFUSAL], `${label}: re-sending the stored non-live voice`);
    assert.equal(await rowText(cid), rowBefore);
    const live = label === "openai en" ? "voice-101" : catalogueIdFor("gemini", "Sulafat")!;
    assert.equal((await patchConnector(tenant(uid), cid, P({ voiceConfig: { voiceId: live } }), check)).status, 200, `${label}: a live pick replaces it`);
  }
  console.log("ok: 5. a stored non-live voice never blocks rename / url / mode / on-off / secret / patience / number; its re-send refused, a live pick accepted");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

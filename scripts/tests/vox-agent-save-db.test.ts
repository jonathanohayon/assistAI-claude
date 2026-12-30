// PATCH /api/vox/connectors/[id]/save (lib/connectors/agent-save.ts) against
// a THROWAWAY Postgres: the REAL route (its gate, the site guard,
// patchConnector's transaction, the voice save's real DB deps); only the
// session is the test's (@/auth swapped by the hooks).
//   1. voice absent → today's connector PATCH: the same status, body and row
//      (the same edit replayed through today's route on the reset row);
//   2. agent {} + voice → today's voice PATCH: the same status, `view` = its
//      body, the same stored voice bytes, no connector_updated event;
//   3. both → the name AND the voice written; one connector_updated event;
//   4. a stale voice (another tab saved first) with an agent edit → 409
//      { error: "stale", view, sentenceKey }, the connector row UNCHANGED
//      (name, enabled, voice, updated_at): nothing half-written;
//   5. the compare-and-set missing INSIDE the transaction (an injected miss:
//      the real connectorVoiceWriteIn on the real tx, the expected value
//      another tab's) → 409 stale, the real connector UPDATE rolled back;
//   6. a refused connector body → 400, nothing written, the voice limit not
//      consumed; another account's connector → 404, nothing written; a
//      reception account → 404; signed out → 401.
// Plain `npm test` skips it. Run it with:  bash scripts/vox-agent-save-db.sh
// Only a 127.0.0.1/localhost URL; mock data only (example.test, +1555).

import assert from "node:assert/strict";

const url = process.env.VOX_AGENT_SAVE_DB_TEST_URL;
if (!url) {
  console.log("skip: vox agent save DB part (no VOX_AGENT_SAVE_DB_TEST_URL — see scripts/vox-agent-save-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE)|OPENAI|REALTIME_API_KEY|XAI|EMAIL_FROM|TAMARAVOX|AGENT_WEBHOOK/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __connectorsWriteHooks?: boolean }).__connectorsWriteHooks) throw new Error("module hooks missing: run through scripts/vox-agent-save-db.sh");
process.env.DATABASE_URL = url;
process.env.INTERNAL_SECRET = "mock-internal-secret";
process.env.CONNECTORS_WRITE = "on";
process.env.CLIENT_AGENT = "all";
// A MOCK sealing key (32 bytes of 0x07), this process only.
process.env.SECRETS_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.SECRETS_KEY_ID = "mockas";

globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`test: no network (${typeof input === "string" ? input : input instanceof URL ? input.href : input.url})`);
}) as typeof fetch;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const A = id(0xa1); // vox
const B = id(0xb1); // vox, another account
const R = id(0xc1); // reception
const K = { a1: id(0x1001), a2: id(0x1002), a3: id(0x1003), a4: id(0x1004), b: id(0x1005), r: id(0x1006) };
const e164 = (n: number) => `+1555${(8100000 + n).toString()}`;
const HOOK = "https://bot.example.com/hook";
const g = globalThis as { __campgateSession?: { user: { id: string; email?: string } } | null };
type Json = Record<string, unknown>;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { sealSecret } = await import("../../lib/crypto/secret-box");
  const saveRoute = await import("../../app/api/vox/connectors/[id]/save/route");
  const itemRoute = await import("../../app/api/dashboard/connectors/[id]/route");
  const voiceRoute = await import("../../app/api/vox/connectors/[id]/voice/route");
  const { voxAgentSave } = await import("../../lib/connectors/agent-save");
  const { connectorsWriteGate } = await import("../../lib/connectors/route-gate");
  const { siteOnlyRefusal } = await import("../../lib/api/site-guard");
  const { patchConnector } = await import("../../lib/connectors/write");
  const { connectorVoiceDbDeps, connectorVoiceWriteIn, voiceAccountSite } = await import("../../lib/voice/connector-voice-deps");
  const { AGENT_SAVE_STALE_SENTENCE_KEY } = await import("../../lib/connectors/agent-save-contract");

  const rows = async <T>(q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown;
    return (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as T[];
  };
  const as = (uid: string | null) => {
    g.__campgateSession = uid ? { user: { id: uid, email: `${uid.slice(-4)}@example.test` } } : null;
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
  const user = async (uid: string, site: string) => {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified, site)
      VALUES (${uid}, ${`${uid.slice(-4)}@agent-save.example.test`}, 'x', 'Mock', 'user', 'premium', 'active', true, ${site})`);
    await db.execute(sql`INSERT INTO agent_configs (user_id, instructions, greeting_instructions, agent_name, voice, primary_language, tools_config, realtime_provider)
      VALUES (${uid}, 'Mock instructions.', 'Hello, Mock here.', 'Mock', 'marin', 'fr', ${tools}::jsonb, NULL)`);
  };
  const connector = async (cid: string, uid: string) => {
    const [{ id: pid }] = await rows<{ id: string }>(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${uid}, ${e164(++numbers)}) RETURNING id`);
    await db.execute(sql`INSERT INTO connectors (id, user_id, name, url, mode, secret, phone_number_id, enabled, voice_config)
      VALUES (${cid}, ${uid}, 'Mock bot', ${HOOK}, 'voice', ${sealed}, ${pid}, true, NULL)`);
  };
  await user(A, "vox");
  await user(B, "vox");
  await user(R, "reception");
  for (const k of [K.a1, K.a2, K.a3, K.a4]) await connector(k, A);
  await connector(K.b, B);
  await connector(K.r, R);

  // ── Helpers ──────────────────────────────────────────────────────────
  type Route = (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  const call = async (fn: Route, path: string, cid: string, body: unknown) => {
    const req = new NextRequest(`http://localhost${path}`, { method: "PATCH", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    const res = await fn(req, { params: Promise.resolve({ id: cid }) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as Json | null };
  };
  const save = (cid: string, body: unknown) => call(saveRoute.PATCH as Route, `/api/vox/connectors/${cid}/save`, cid, body);
  const todayConnector = (cid: string, body: unknown) => call(itemRoute.PATCH as Route, `/api/dashboard/connectors/${cid}`, cid, body);
  const todayVoice = (cid: string, body: unknown) => call(voiceRoute.PATCH as unknown as Route, `/api/vox/connectors/${cid}/voice`, cid, body);
  const getVoice = async (cid: string) => {
    const res = await voiceRoute.GET(new Request("http://localhost/x"), { params: Promise.resolve({ id: cid }) });
    assert.equal(res.status, 200, `GET voice ${cid}`);
    return (await res.json()) as { engineTag: string; ifMatch: string };
  };
  const fromScreen = async (cid: string, profile: unknown) => {
    const v = await getVoice(cid);
    return { profile, engineTag: v.engineTag, ifMatch: v.ifMatch };
  };
  const row = async (cid: string) =>
    (await rows<{ name: string; enabled: boolean; v: string | null; u: string }>(sql`SELECT name, enabled, voice_config::text AS v, updated_at::text AS u FROM connectors WHERE id = ${cid}`))[0];
  const snapshot = async () => JSON.stringify(await rows(sql`SELECT id, name, enabled, voice_config::text AS v, updated_at::text AS u FROM connectors ORDER BY id`));
  const events = async (uid: string, ev: string) => Number((await rows<{ n: number }>(sql`SELECT count(*)::int AS n FROM events WHERE user_id = ${uid} AND event = ${ev}`))[0].n);
  /** The voice save limiter's ledger (lib/rate-limit-db.ts: app_settings rate_limit:<bucket>), as stored. */
  const consumed = async () => (await rows<{ v: string }>(sql`SELECT value::text AS v FROM app_settings WHERE key = 'rate_limit:connector_voice_save'`))[0]?.v ?? null;
  const resetRow = async (cid: string) => db.execute(sql`UPDATE connectors SET name = 'Mock bot', enabled = true, voice_config = NULL WHERE id = ${cid}`);
  const strip = (r: Awaited<ReturnType<typeof row>>) => ({ name: r.name, enabled: r.enabled, v: r.v });

  as(A);

  // ── 1. voice absent → today's connector PATCH ─────────────────────────
  {
    const now = await save(K.a1, { agent: { name: "Renamed" } });
    const rowNow = strip(await row(K.a1));
    await resetRow(K.a1);
    const today = await todayConnector(K.a1, { name: "Renamed" });
    const rowToday = strip(await row(K.a1));
    assert.equal(now.status, 200);
    assert.deepEqual(now, today, "the same status + body as today's connector PATCH");
    assert.deepEqual(rowNow, rowToday, "the same row");
    assert.equal(rowNow.v, null, "the voice untouched");
    console.log("ok: 1. voice absent = today's connector PATCH (status, body, row)");
  }

  // ── 2. agent {} + voice → today's voice PATCH ─────────────────────────
  {
    await resetRow(K.a2);
    const ev0 = await events(A, "connector_updated");
    const body = await fromScreen(K.a2, { style: { speed: 3 } });
    const now = await save(K.a2, { agent: {}, voice: body });
    const storedNow = (await row(K.a2)).v;
    assert.equal(await events(A, "connector_updated"), ev0, "a voice-only save logs no connector edit (today's voice PATCH logs none)");
    await resetRow(K.a2);
    const today = await todayVoice(K.a2, await fromScreen(K.a2, { style: { speed: 3 } }));
    const storedToday = (await row(K.a2)).v;
    assert.equal(now.status, 200);
    assert.equal(today.status, 200);
    assert.deepEqual(now.body!.view, today.body, "view = today's voice 200 body");
    assert.equal(storedNow, storedToday, "the same stored voice bytes");
    assert.ok(storedNow, "a voice stored");
    console.log("ok: 2. agent {} + voice = today's voice PATCH (status, view, stored bytes)");
  }

  // ── 3. both → both written ────────────────────────────────────────────
  {
    await resetRow(K.a3);
    const ev0 = await events(A, "connector_updated");
    // Stop 3, not 2: the middle stop (2) is stored ABSENT by tamara-voice (« normal = absent »), so it
    // can't show that the voice was written.
    const r = await save(K.a3, { agent: { name: "Both", enabled: false }, voice: await fromScreen(K.a3, { style: { speed: 3 } }) });
    assert.equal(r.status, 200);
    const after = await row(K.a3);
    assert.equal(after.name, "Both");
    assert.equal(after.enabled, false);
    assert.deepEqual((JSON.parse(after.v!) as { style: unknown }).style, { speed: 3 }, "the voice written");
    assert.equal(await events(A, "connector_updated"), ev0 + 1, "one connector_updated event");
    assert.equal((r.body!.view as { ifMatch: string }).ifMatch, (await getVoice(K.a3)).ifMatch, "view = the saved state");
    console.log("ok: 3. agent + voice: both written");
  }

  // ── 4. a stale voice (another tab saved first) → 409, nothing written ──
  {
    await resetRow(K.a4);
    const tabOne = await fromScreen(K.a4, { style: { speed: 4 } });
    assert.equal((await todayVoice(K.a4, await fromScreen(K.a4, { style: { speed: 1 } }))).status, 200, "the other tab saves first");
    const before = await row(K.a4);
    const r = await save(K.a4, { agent: { name: "Half", enabled: false }, voice: tabOne });
    assert.equal(r.status, 409);
    assert.equal(r.body!.error, "stale", "today's 409 error");
    assert.equal(r.body!.sentenceKey, AGENT_SAVE_STALE_SENTENCE_KEY);
    assert.equal((r.body!.view as { ifMatch: string }).ifMatch, (await getVoice(K.a4)).ifMatch, "view = the other tab's saved state");
    assert.deepEqual(await row(K.a4), before, "the connector row UNCHANGED (name, enabled, voice, updated_at)");
    console.log("ok: 4. a stale voice: 409 + sentenceKey, the connector row unchanged");
  }

  // ── 5. the compare-and-set misses INSIDE the transaction → rolled back ──
  {
    await resetRow(K.a4);
    const before = await row(K.a4);
    const deps = {
      gate: connectorsWriteGate,
      siteRefusal: (u: string) => siteOnlyRefusal(u, ["vox"]),
      patch: (a: Parameters<typeof patchConnector>[0], cid: string, p: Parameters<typeof patchConnector>[2], inTx?: Parameters<typeof patchConnector>[4]) =>
        patchConnector(a, cid, p, undefined, inTx),
      accountSite: voiceAccountSite,
      voice: connectorVoiceDbDeps,
      // An injected miss: the real statement on the real transaction, expecting another tab's voice.
      writeIn: (tx: Parameters<typeof connectorVoiceWriteIn>[0], u: string, cid: string, _expected: unknown, next: unknown) =>
        connectorVoiceWriteIn(tx, u, cid, { version: 2, marker: "another tab" }, next),
    };
    const req = new NextRequest(`http://localhost/api/vox/connectors/${K.a4}/save`, {
      method: "PATCH",
      body: JSON.stringify({ agent: { name: "Half" }, voice: await fromScreen(K.a4, { style: { speed: 4 } }) }),
      headers: { "content-type": "application/json" },
    });
    const res = await voxAgentSave(req, K.a4, deps);
    assert.equal(res.status, 409);
    const b = (await res.json()) as Json;
    assert.equal(b.error, "stale");
    assert.equal(b.sentenceKey, AGENT_SAVE_STALE_SENTENCE_KEY);
    assert.deepEqual(await row(K.a4), before, "the connector UPDATE (name) rolled back with the miss");
    console.log("ok: 5. a compare-and-set miss in the transaction: 409, the connector UPDATE rolled back");
  }

  // ── 6. refusals / guards: nothing written ─────────────────────────────
  {
    const snap = await snapshot();
    const c0 = await consumed();
    const voice = await fromScreen(K.a1, { style: { speed: 3 } });
    const refused = await save(K.a1, { agent: { phoneNumberId: "x" }, voice });
    assert.deepEqual(refused, { status: 400, body: { error: "number_not_editable", fields: ["phoneNumberId"] } }, "today's 400");
    assert.equal((await save(K.a1, { agent: { voiceConfig: null }, voice })).status, 400, "agent.voiceConfig with voice");
    as(A);
    assert.equal((await save(K.b, { agent: { name: "X" }, voice })).status, 404, "another account's connector");
    as(R);
    assert.equal((await save(K.r, { agent: { name: "X" } })).status, 404, "a reception account (the vox site guard)");
    as(null);
    assert.equal((await save(K.a1, { agent: { name: "X" } })).status, 401, "signed out");
    as(A);
    assert.equal(await snapshot(), snap, "nothing written by any refusal");
    assert.equal(await consumed(), c0, "the voice limit not consumed by a refused connector");
    console.log("ok: 6. refusals: 400 / 404 / 401, nothing written, nothing consumed");
  }

  // ── 7. The avatar: set, kept, cleared, refused ────────────────────────
  {
    const avatarOf = async (cid: string) => (await rows<{ avatar: string | null }>(sql`SELECT avatar FROM connectors WHERE id = ${cid}`))[0].avatar;
    await resetRow(K.a1);
    assert.equal(await avatarOf(K.a1), null, "none by default: nothing ever picks one");
    const set = await save(K.a1, { agent: { avatar: "07" } });
    assert.equal(set.status, 200);
    assert.equal((set.body!.connector as Json).avatar, "07", "read back");
    assert.equal(await avatarOf(K.a1), "07");
    assert.equal(await avatarOf(K.a2), null, "the account's other agent untouched");
    assert.equal((await save(K.a1, { agent: { name: "Kept" } })).status, 200);
    assert.equal(await avatarOf(K.a1), "07", "saving another field keeps it");
    assert.equal((await save(K.a1, { agent: {}, voice: await fromScreen(K.a1, { style: { speed: 3 } }) })).status, 200);
    assert.equal(await avatarOf(K.a1), "07", "a voice save keeps it");
    const snap = await snapshot();
    for (const bad of ["21", "", 7, "https://example.com/a.webp"]) {
      assert.deepEqual(await save(K.a1, { agent: { name: "Half", avatar: bad } }), { status: 400, body: { error: "invalid_body", fields: ["avatar"] } }, `${bad} refused`);
    }
    as(B);
    assert.equal((await save(K.a1, { agent: { avatar: "08" } })).status, 404, "another account can't set it");
    assert.equal((await todayConnector(K.a1, { avatar: "08" })).status, 404, "nor by the dashboard route");
    as(A);
    assert.equal(await snapshot(), snap, "nothing written by any refusal");
    assert.equal(await avatarOf(K.a1), "07");
    const cleared = await save(K.a1, { agent: { avatar: null } });
    assert.equal(cleared.status, 200);
    assert.ok(!("avatar" in (cleared.body!.connector as Json)), "« Sans avatar »: absent from the read");
    assert.equal(await avatarOf(K.a1), null, "« Sans avatar » clears it");
    console.log("ok: 7. avatar: set / kept by other saves / cleared; an unknown id and another account refused, nothing written");
  }

  console.log("vox-agent-save-db: all passed");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

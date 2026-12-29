// The internal call-centres API's read routes on a THROWAWAY Postgres: the
// real exported handlers, sessions and storage. Around them, the same address
// holds a reception account.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-reads-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";

const url = process.env.CALL_CENTRES_READS_DB_URL;
if (!url) {
  console.log("skip: call-centres reads DB part (no CALL_CENTRES_READS_DB_URL — see scripts/call-centres-reads-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
type Ambient = { session: { user: { id: string } } | null; headers: Record<string, string>; reads: string[] };
const ambient = (globalThis as unknown as { __ccAmbient?: Ambient }).__ccAmbient!;
if (!ambient) throw new Error("module hooks missing: run through scripts/call-centres-reads-db.sh");
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

const SECRET = "mock-secret-0123456789-0123456789-abc";
process.env.DATABASE_URL = url;
process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";
process.env.CALL_CENTRES_API_SECRET = SECRET;
process.env.SITES_LIVE = "leads";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const [ONE, TWO, RECEPTION, ADMIN] = [0xa01, 0xa02, 0xa03, 0xa04].map(id);
const HASH = "mock-hash-never-compared";
const EMAIL = "same@example.com";

type Row = Record<string, unknown>;
type Answer = { status: number; json: Row };

async function main() {
  const { NextRequest } = await import("next/server");
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { newSession } = await import("../../lib/call-centres-api/session-token");
  const { OPTIONS } = await import("../../lib/call-centres-api/options");
  const { VOICES } = await import("../../lib/call-centres-api/voices");
  const { passwordFingerprint } = await import("../../lib/auth/password-fingerprint");
  type Route = { GET: (r: InstanceType<typeof NextRequest>) => Promise<Response> };
  const ROUTES: Record<string, Route> = {
    options: await import("../../app/api/internal/call-centres/v1/options/route"),
    voices: await import("../../app/api/internal/call-centres/v1/voices/route"),
  };

  const token = (uid: string, hash = HASH) => newSession(uid, passwordFingerprint(hash)).session;
  /** `path`: a route's name, with its query. */
  const get = async (path: string, session: string | null, headers: Record<string, string> = {}): Promise<Answer> => {
    ambient.session = { user: { id: RECEPTION } };
    ambient.reads = [];
    const target = new URL(`https://app.example.com/api/internal/call-centres/v1/${path}`);
    target.searchParams.set("asUserId", RECEPTION);
    const res = await ROUTES[path.split("?")[0]].GET(
      new NextRequest(target, { headers: { "x-cc-secret": SECRET, ...(session === null ? {} : { "x-cc-session": session }), ...headers } }),
    );
    assert.deepEqual(ambient.reads, [], "the browser session and the ambient headers are not read");
    assert.equal(res.headers.get("cache-control"), "no-store");
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Row) : {} };
  };
  const refused = (error: string, status: number) => ({ status, json: { error } });

  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale) VALUES
    (${ONE}, ${EMAIL}, ${HASH}, 'user', true, 'leads', 'fr'),
    (${TWO}, 'two@example.com', ${HASH}, 'user', true, 'leads', 'en'),
    (${RECEPTION}, ${EMAIL}, ${HASH}, 'user', true, 'reception', 'he'),
    (${ADMIN}, 'admin@example.com', ${HASH}, 'admin', true, 'leads', 'fr')`);

  // ── 1. The secret, the site, the session, the account: every route ──────
  for (const path of Object.keys(ROUTES)) {
    // voices is asked without its language: what comes before it is answered first.
    for (const secret of ["", "wrong", `${SECRET}x`]) {
      assert.deepEqual(await get(path, token(ONE), { "x-cc-secret": secret }), { status: 404, json: {} }, `${path}: secret "${secret}"`);
    }
    process.env.SITES_LIVE = "";
    assert.deepEqual(await get(path, token(ONE)), refused("unavailable", 503), `${path}: closed site`);
    process.env.SITES_LIVE = "leads";
    for (const [why, session] of [
      ["none", null], ["changed", `${token(ONE)}x`], ["reception", token(RECEPTION)], ["admin", token(ADMIN)], ["old password", token(ONE, "before")], ["unknown", token(id(0xfff))],
    ] as const) {
      assert.deepEqual(await get(path, session, { "x-cc-expected-account": TWO }), refused("signed_out", 401), `${path}, session: ${why}`);
    }
    assert.deepEqual(await get(path, token(ONE), { "x-cc-expected-account": TWO }), refused("account_changed", 409), `${path}: another account`);
    const own = await get(path === "voices" ? "voices?language=fr" : path, token(ONE), { "x-cc-expected-account": ONE });
    assert.equal(own.status, 200, `${path}: the expected account`);
    assert.deepEqual(Object.keys(own.json), [path], `${path}: one key, its name`);
  }
  console.log(`ok: ${Object.keys(ROUTES).length} routes: 404, 503, 401, 409, then the answer`);

  // ── 2. Options and voices ──────────────────────────────────────────────
  {
    for (const account of [ONE, TWO]) assert.deepEqual(await get("options", token(account)), { status: 200, json: { options: OPTIONS } });
    assert.equal(((await get("options", token(ONE))).json.options as Row).opening, null, "sent as null, not left out");
    for (const language of ["fr", "en"]) assert.deepEqual(await get(`voices?language=${language}`, token(ONE)), { status: 200, json: { voices: VOICES } }, language);
    for (const query of ["", "?language=", "?language=he", "?language=FR", "?language=fr-FR", "?language=fr&language=en", "?language=fr&language=fr", "?Language=fr", "?lang=fr"]) {
      assert.deepEqual(await get(`voices${query}`, token(ONE)), refused("invalid_request", 400), `voices${query}`);
    }
    console.log("ok: options for every account; voices in fr or en, else 400");
  }
  console.log("ALL CALL-CENTRES READS DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

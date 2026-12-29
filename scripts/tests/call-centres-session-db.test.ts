// The internal call-centres API's session routes on a THROWAWAY Postgres: the
// real exported handlers, the real deps, limiter, bcrypt and token. The same
// address holds an account on every site, each with its own password, and every
// call carries a hostile Host, browser cookie and relay headers; the ambient
// request state (auth.ts, next/headers) says "reception" too, and is counted.
// Every statement sent to the database is recorded: a read of `users` must be
// for the call-centres site.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-session-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com,
// documentation IPs). Never prints a token or a hash.

import assert from "node:assert/strict";

const url = process.env.CALL_CENTRES_SESSION_DB_URL;
if (!url) {
  console.log("skip: call-centres session DB part (no CALL_CENTRES_SESSION_DB_URL — see scripts/call-centres-session-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
type Ambient = { session: { user: { id: string } } | null; headers: Record<string, string>; reads: string[] };
const ambient = (globalThis as unknown as { __ccAmbient?: Ambient }).__ccAmbient!;
if (!ambient) throw new Error("module hooks missing: run through scripts/call-centres-session-db.sh");
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

const SECRET = "mock-secret-0123456789-0123456789-abc";
const RELAY = "mock-relay-secret";
process.env.DATABASE_URL = url;
process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";
process.env.CALL_CENTRES_API_SECRET = SECRET;
process.env.SITES_LIVE = "leads";
process.env.SITE_HOSTS = "reception=app.example.com;leads=leads.example.com;vox=vox.example.com";
process.env.SITE_PROXY_SECRET = RELAY;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const LEADS = id(0xc01);
const RECEPTION = id(0xc02);
const VOX = id(0xc03);
const ADMIN = id(0xc04);
const UNVERIFIED = id(0xc05);
const NO_PASSWORD = id(0xc06);
const OTHER = id(0xc07);
const RECEPTION_ONLY = id(0xc08);
const LIMITED = id(0xc09);
const GONE = id(0xc0a);
const EMAIL = "same@example.com";
const P_LEADS = "leads-pass-123";
const P_RECEPTION = "reception-pass-123";
const P_VOX = "vox-pass-123";
const HOUR = 3_600_000;

// What a caller could add to steer a request to another site or account.
const HOSTILE: Record<string, Record<string, string>> = {
  "reception host": { host: "app.example.com", "x-forwarded-host": "app.example.com", "x-tamara-site": "reception" },
  "vox host": { host: "vox.example.com", "x-forwarded-host": "vox.example.com", "x-tamara-site": "vox" },
  "valid relay to reception": { host: "leads.example.com", "x-tamara-site-host": "app.example.com", "x-tamara-site-proxy-secret": RELAY, "x-tamara-client-ip": "203.0.113.99" },
  "refused relay": { host: "app.example.com", "x-tamara-site-host": "vox.example.com", "x-tamara-site-proxy-secret": "wrong", "x-tamara-client-ip": "203.0.113.99" },
};
const COOKIE = { cookie: "__Secure-authjs.session-token=mock; authjs.session-token=mock; NEXT_LOCALE=he" };

type Row = Record<string, unknown>;
type Session = { session: string; expiresAt: string };

async function main() {
  const { NextRequest } = await import("next/server");
  const bcrypt = (await import("bcryptjs")).default;
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const T = await import("../../lib/call-centres-api/session-token");
  const E = await import("../../lib/call-centres-api/ended-sessions");
  const { credentialsDeps } = await import("../../lib/auth/credentials-deps");
  const { passwordFingerprint } = await import("../../lib/auth/password-fingerprint");
  const V1 = "../../app/api/internal/call-centres/v1";
  type Handler = (req: InstanceType<typeof NextRequest>) => Promise<Response>;
  const POST = async (p: string) => ((await import(`${V1}/${p}/route`)) as { POST: Handler }).POST;
  const signInRoute = await POST("auth/sign-in");
  const renewRoute = await POST("auth/renew");
  const signOutRoute = await POST("auth/sign-out");
  const accountRoute = ((await import(`${V1}/account/route`)) as { GET: Handler }).GET;

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };

  // Every statement sent while a route runs.
  type Statement = { text: string; params: unknown[] };
  let recorded: Statement[] | null = null;
  const client = (db as unknown as { session: { client: { options: { debug: unknown } } } }).session.client;
  client.options.debug = (_c: number, text: string, params: unknown[]) => recorded?.push({ text, params });

  // Every line printed while a route runs.
  const printed: string[] = [];
  const consoles = ["log", "warn", "error", "info"] as const;
  const original = consoles.map((k) => console[k]);

  const secretsUsed = new Set<string>([SECRET, P_LEADS, P_RECEPTION, P_VOX]);
  let usersReads = 0;
  const call = async (handler: Handler, path: string, headers: Record<string, string>, body?: unknown) => {
    const all: Record<string, string> = { "x-cc-secret": SECRET, ...COOKIE, ...HOSTILE["reception host"], ...headers };
    ambient.headers = all;
    ambient.session = { user: { id: RECEPTION } };
    ambient.reads = [];
    recorded = [];
    consoles.forEach((k) => (console[k] = (...a: unknown[]) => void printed.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "))));
    let res: Response;
    try {
      res = await handler(
        new NextRequest(`https://${all.host}/api/internal/call-centres/v1/${path}?site=reception&asUserId=${RECEPTION}`, {
          method: path === "account" ? "GET" : "POST",
          headers: all,
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      );
    } finally {
      consoles.forEach((k, i) => (console[k] = original[i]));
    }
    const seen = recorded;
    recorded = null;
    assert.deepEqual(ambient.reads, [], `${path}: neither the browser session nor the ambient headers are read`);
    for (const s of seen) {
      if (!/\b(from|join|update|into)\s+"?users\b/i.test(s.text)) continue;
      usersReads += 1;
      assert.match(s.text, /"users"\."site" = \$/, `${path}: users is read by site`);
      assert.ok(s.params.includes("leads"), `${path}: users is read on the call-centres site`);
      assert.ok(!s.params.includes("reception") && !s.params.includes("vox"), `${path}: no other site is asked`);
    }
    assert.equal(res.headers.get("cache-control"), "no-store");
    const text = await res.text();
    return { status: res.status, json: JSON.parse(text) as Row, retryAfter: res.headers.get("retry-after"), statements: seen };
  };
  const got = (a: { status: number; json: Row }) => ({ status: a.status, json: a.json });
  let ipSeq = 0;
  const freshIp = () => `198.51.100.${++ipSeq}`;
  const signIn = (email: string, password: string, headers: Record<string, string> = {}) => {
    secretsUsed.add(password);
    return call(signInRoute, "auth/sign-in", { "x-cc-visitor-ip": freshIp(), ...headers }, { email, password, site: "reception", userId: RECEPTION });
  };
  const withSession = (session: string, headers: Record<string, string>) => ({ "x-cc-session": session, ...headers });
  const account = (s: string, h: Record<string, string> = {}) => call(accountRoute, "account", withSession(s, h));
  const renew = (s: string, h: Record<string, string> = {}) => call(renewRoute, "auth/renew", withSession(s, h));
  const signOut = (s: string, h: Record<string, string> = {}) => call(signOutRoute, "auth/sign-out", withSession(s, h));
  const session = async (email = EMAIL, password = P_LEADS): Promise<string> => {
    const a = await signIn(email, password);
    assert.equal(a.status, 200, `sign-in ${email}`);
    const s = (a.json as Session).session;
    secretsUsed.add(s);
    return s;
  };
  const SIGNED_OUT = { status: 401, json: { error: "signed_out" } };
  const REFUSED = { status: 401, json: { error: "invalid_credentials" } };
  const UNAVAILABLE = { status: 503, json: { error: "unavailable" } };
  const DONE = { status: 200, json: {} };
  const endedRows = async () => Number((await rows(sql`SELECT count(*)::int AS n FROM app_settings WHERE starts_with(key, ${E.ENDED_SESSION_PREFIX})`))[0].n);

  const h = (p: string) => bcrypt.hash(p, 4);
  const hashes = { leads: await h(P_LEADS), reception: await h(P_RECEPTION), vox: await h(P_VOX) };
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale, display_name, time_zone) VALUES
    (${LEADS}, ${EMAIL}, ${hashes.leads}, 'user', true, 'leads', 'he', 'Mock Leads Co', NULL),
    (${RECEPTION}, ${EMAIL}, ${hashes.reception}, 'user', true, 'reception', 'he', 'Mock Reception Co', 'Asia/Jerusalem'),
    (${VOX}, ${EMAIL}, ${hashes.vox}, 'user', true, 'vox', 'en', 'Mock Vox Co', 'Europe/London'),
    (${ADMIN}, 'admin@example.com', ${hashes.leads}, 'admin', true, 'leads', 'fr', '', NULL),
    (${UNVERIFIED}, 'unverified@example.com', ${hashes.leads}, 'user', false, 'leads', 'fr', '', NULL),
    (${NO_PASSWORD}, 'no-password@example.com', '', 'user', true, 'leads', 'fr', '', NULL),
    (${OTHER}, 'other@example.com', ${hashes.leads}, 'user', true, 'leads', 'en', 'Mock Other Co', 'Asia/Jerusalem'),
    (${LIMITED}, 'limited@example.com', ${hashes.leads}, 'user', true, 'leads', 'fr', '', NULL),
    (${GONE}, 'gone@example.com', ${hashes.leads}, 'user', true, 'leads', 'fr', '', NULL),
    (${RECEPTION_ONLY}, 'reception-only@example.com', ${hashes.reception}, 'user', true, 'reception', 'fr', '', NULL)`);
  const otherSites = async () => JSON.stringify(await rows(sql`SELECT u.*, u.xmin::text AS x FROM users u WHERE site <> 'leads' ORDER BY id`));
  const untouched = await otherSites();

  // Swept by the first sign-out below (section 7 waits for it).
  await db.execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES (${`${E.ENDED_SESSION_PREFIX}swept-by-sign-out`}, '1', now() - interval '14 hours')`);

  // ── 1. One address on every site, hostile headers on every route ───────
  const ACCOUNT = { id: LEADS, email: EMAIL, displayName: "Mock Leads Co", locale: "fr", timeZone: "Europe/Paris" };
  for (const [why, hostile] of Object.entries(HOSTILE)) {
    for (const p of [P_RECEPTION, P_VOX]) assert.deepEqual(got(await signIn(EMAIL, p, hostile)), REFUSED, `${why}: another site's password`);
    assert.deepEqual(got(await signIn("reception-only@example.com", P_RECEPTION, hostile)), REFUSED, `${why}: an address known on reception only`);

    const a = await signIn(EMAIL, P_LEADS, hostile);
    assert.equal(a.status, 200, why);
    assert.deepEqual(Object.keys(a.json).sort(), ["expiresAt", "session"]);
    const s = a.json as Session;
    secretsUsed.add(s.session);
    assert.ok(Math.abs(Date.parse(s.expiresAt) - Date.now() - HOUR) < 60_000, "expires in an hour");
    assert.deepEqual(got(await account(s.session, hostile)), { status: 200, json: ACCOUNT }, why);

    const r = await renew(s.session, hostile);
    assert.equal(r.status, 200, why);
    assert.deepEqual(Object.keys(r.json).sort(), ["expiresAt", "session"]);
    assert.deepEqual(got(await account((r.json as Session).session, hostile)), { status: 200, json: ACCOUNT }, why);
    assert.deepEqual(got(await signOut(s.session, hostile)), DONE, why);
    assert.deepEqual(got(await account(s.session, hostile)), SIGNED_OUT, why);
  }
  assert.equal(await otherSites(), untouched, "no row of another site was written");
  const named = JSON.stringify(await rows(sql`SELECT user_id, metadata, message FROM events`));
  for (const other of [RECEPTION, VOX, RECEPTION_ONLY]) assert.ok(!named.includes(other), "no event names another site's account");
  assert.ok(named.includes(LEADS), "control: the events of these sign-ins are there");
  assert.ok(usersReads > 20, `control: the reads of users were seen (${usersReads})`);
  console.log(`ok: ${Object.keys(HOSTILE).length} hostile header sets × 4 routes: only the call-centres account is read or answered`);

  // ── 2. account's values ───────────────────────────────────────────────
  assert.deepEqual((await account(await session("other@example.com"))).json, {
    id: OTHER, email: "other@example.com", displayName: "Mock Other Co", locale: "en", timeZone: "Europe/Paris",
  });
  console.log("ok: account: stored locale, he → fr; Europe/Paris whether no zone or Asia/Jerusalem is stored; no country");

  // ── 3. The refusals of a sign-in: one body, one compare ────────────────
  {
    const realCompare = credentialsDeps.compare;
    let compares = 0;
    credentialsDeps.compare = (p, x) => {
      compares += 1;
      return realCompare(p, x);
    };
    for (const [why, email, password] of [
      ["unknown address", "nobody@example.com", P_LEADS],
      ["wrong password", EMAIL, "wrong-pass-123"],
      ["unverified account, right password", "unverified@example.com", P_LEADS],
      ["account without a password", "no-password@example.com", P_LEADS],
      ["admin account, right password", "admin@example.com", P_LEADS],
    ]) {
      compares = 0;
      assert.deepEqual(got(await signIn(email, password)), REFUSED, why);
      assert.equal(compares, 1, `${why}: one compare`);
    }
    // The password changes between the compare and the answer: the session is
    // bound to the hash that was compared, so none is handed out.
    credentialsDeps.compare = async (p, x) => {
      const ok = await realCompare(p, x);
      const keep = recorded; // this write is the test's, not the route's
      recorded = null;
      await db.execute(sql`UPDATE users SET password_hash = ${await h("changed-meanwhile")} WHERE id = ${OTHER}`);
      recorded = keep;
      return ok;
    };
    assert.deepEqual(got(await signIn("other@example.com", P_LEADS)), REFUSED, "an old password never opens a session on the new one");
    credentialsDeps.compare = realCompare;
    await db.execute(sql`UPDATE users SET password_hash = ${hashes.leads} WHERE id = ${OTHER}`);
    console.log("ok: sign-in refusals: the same answer, one compare each; the session is bound to the hash that was compared");
  }

  // ── 4. Accounts that may not act, whatever signed the token ────────────
  {
    const made = (uid: string, hash: string) => T.newSession(uid, passwordFingerprint(hash)).session;
    assert.equal((await account(made(LEADS, hashes.leads))).status, 200, "control: a token made this way is accepted");
    for (const [why, token] of [
      ["admin", made(ADMIN, hashes.leads)],
      ["unverified", made(UNVERIFIED, hashes.leads)],
      ["reception", made(RECEPTION, hashes.reception)],
      ["vox", made(VOX, hashes.vox)],
      ["no such account", made(id(0xfff), hashes.leads)],
      ["another password", made(LEADS, hashes.vox)],
      ["changed token", `${made(LEADS, hashes.leads)}x`],
      ["no token", ""],
    ]) {
      assert.deepEqual(got(await account(token)), SIGNED_OUT, `account: ${why}`);
      assert.deepEqual(got(await renew(token)), SIGNED_OUT, `renew: ${why}`);
    }
    // An account that becomes unable to act while signed in.
    const s = await session();
    for (const [change, back] of [
      [sql`UPDATE users SET role = 'admin' WHERE id = ${LEADS}`, sql`UPDATE users SET role = 'user' WHERE id = ${LEADS}`],
      [sql`UPDATE users SET email_verified = false WHERE id = ${LEADS}`, sql`UPDATE users SET email_verified = true WHERE id = ${LEADS}`],
    ]) {
      await db.execute(change);
      assert.deepEqual(got(await account(s)), SIGNED_OUT);
      await db.execute(back);
      assert.equal((await account(s)).status, 200);
    }
    console.log("ok: admin, unverified, reception, vox and unknown accounts never act");
  }

  // ── 5. Password change and deletion end the session at the next call ───
  {
    const s1 = await session("other@example.com");
    const s2 = await session("other@example.com");
    await db.execute(sql`UPDATE users SET password_hash = ${await h("new-pass-456")} WHERE id = ${OTHER}`);
    for (const s of [s1, s2]) {
      assert.deepEqual(got(await account(s)), SIGNED_OUT, "password changed");
      assert.deepEqual(got(await renew(s)), SIGNED_OUT, "password changed: no renewal");
    }
    assert.equal((await account(await session("other@example.com", "new-pass-456"))).status, 200);

    const gone = await session("gone@example.com");
    const { fullyDeleteUser } = await import("../../lib/release-user");
    consoles.forEach((k) => (console[k] = () => {}));
    await fullyDeleteUser(GONE).finally(() => consoles.forEach((k, i) => (console[k] = original[i])));
    assert.equal((await rows(sql`SELECT id FROM users WHERE id = ${GONE}`)).length, 0);
    assert.deepEqual(got(await account(gone)), SIGNED_OUT, "account deleted");
    assert.deepEqual(got(await renew(gone)), SIGNED_OUT, "account deleted: no renewal");
    assert.deepEqual(got(await signOut(gone)), DONE, "account deleted: signing out is still done");
    console.log("ok: a password change and an account deletion end every session at the next call");
  }

  // ── 6. Sign-out ────────────────────────────────────────────────────────
  {
    const a = await session();
    const b = await session();
    const a2 = ((await renew(a)).json as Session).session;
    const a3 = ((await renew(a2)).json as Session).session;
    const before = await endedRows();
    assert.deepEqual(got(await signOut(a2)), DONE);
    for (const s of [a, a2, a3]) {
      assert.deepEqual(got(await account(s)), SIGNED_OUT, "every copy of the session is over");
      assert.deepEqual(got(await renew(s)), SIGNED_OUT);
    }
    assert.equal((await account(b)).status, 200, "another session of the account lives");
    assert.deepEqual(got(await signOut(a)), DONE, "already over");
    assert.equal(await endedRows(), before + 1, "one row per session");

    // Nothing is written for a token that was not signed here, or none.
    for (const token of ["", "x.y", `${b.split(".")[0]}.${a.split(".")[1]}`]) {
      const r = await signOut(token);
      assert.deepEqual(got(r), DONE);
      assert.equal(r.statements.length, 0, "no statement at all");
    }
    assert.equal(await endedRows(), before + 1);
    assert.equal((await account(b)).status, 200);

    // An expired token: its renewed copy ends too. Past 12 h: nothing to end.
    const c = await session();
    const real = T.sessionClock.now;
    T.sessionClock.now = () => Date.now() + 50 * 60_000;
    const c2 = ((await renew(c)).json as Session).session;
    T.sessionClock.now = () => Date.now() + 70 * 60_000;
    assert.deepEqual(got(await account(c)), SIGNED_OUT, "1 h without renewal");
    assert.equal((await account(c2)).status, 200, "control: the renewed copy lives");
    assert.deepEqual(got(await signOut(c)), DONE);
    assert.deepEqual(got(await account(c2)), SIGNED_OUT, "ended through its expired copy");
    T.sessionClock.now = () => Date.now() + 13 * HOUR;
    const late = await signOut(b);
    assert.deepEqual(got(late), DONE);
    assert.equal(late.statements.length, 0, "past 12 h: nothing to write");
    T.sessionClock.now = real;

    // The row cannot be written, or not be read: never {} and never accepted.
    const d = await session();
    await db.execute(sql.raw(`CREATE FUNCTION refuse_ended() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`));
    await db.execute(sql.raw(`CREATE TRIGGER refuse_ended BEFORE INSERT ON app_settings FOR EACH ROW WHEN (starts_with(NEW.key, '${E.ENDED_SESSION_PREFIX}')) EXECUTE FUNCTION refuse_ended()`));
    assert.deepEqual(got(await signOut(d)), UNAVAILABLE, "the row was not written");
    await db.execute(sql.raw(`DROP TRIGGER refuse_ended ON app_settings`));
    assert.equal((await account(d)).status, 200, "and the session is indeed not over");
    await db.execute(sql.raw(`ALTER TABLE app_settings RENAME TO app_settings_away`));
    assert.deepEqual(got(await account(d)), UNAVAILABLE, "the ended sessions cannot be read");
    assert.deepEqual(got(await renew(d)), UNAVAILABLE);
    await db.execute(sql.raw(`ALTER TABLE app_settings_away RENAME TO app_settings`));
    await db.execute(sql.raw(`ALTER TABLE users RENAME TO users_away`));
    assert.deepEqual(got(await account(d)), UNAVAILABLE, "the account cannot be read");
    assert.deepEqual(got(await signIn(EMAIL, P_LEADS)), UNAVAILABLE);
    await db.execute(sql.raw(`ALTER TABLE users_away RENAME TO users`));
    assert.deepEqual(got(await signOut(d)), DONE);

    // Sign-out and renewals at the same time: whatever a renewal answered, it
    // is over once the sign-out has answered.
    const raw = (handler: Handler, s: string) =>
      handler(new NextRequest("https://leads.example.com/", { method: "POST", headers: { "x-cc-secret": SECRET, "x-cc-session": s } })).then(async (r) => ({ status: r.status, json: (await r.json()) as Row }));
    for (let round = 0; round < 10; round++) {
      const s = await session("other@example.com", "new-pass-456");
      const all = await Promise.all([raw(renewRoute, s), raw(renewRoute, s), raw(signOutRoute, s), raw(renewRoute, s), raw(renewRoute, s)]);
      assert.deepEqual(all[2], DONE);
      for (const r of [all[0], all[1], all[3], all[4]]) {
        if (r.status === 401) continue;
        assert.equal(r.status, 200);
        assert.deepEqual(got(await account((r.json as Session).session)), SIGNED_OUT, "a copy renewed meanwhile is over too");
      }
      assert.deepEqual(got(await account(s)), SIGNED_OUT);
    }
    console.log("ok: sign-out ends every copy, not the other sessions; unsigned → nothing written; not recorded → 503; concurrent renewals end too");
  }

  // ── 7. The sweep ───────────────────────────────────────────────────────
  {
    const P = E.ENDED_SESSION_PREFIX;
    const old = () => rows(sql`SELECT key FROM app_settings WHERE key = ${`${P}swept-by-sign-out`}`);
    for (let i = 0; i < 50 && (await old()).length; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal((await old()).length, 0, "a sign-out sweeps the old rows");

    // The row is dated by the database, whatever this process's clock says.
    const s = await session();
    const before = new Set((await rows(sql`SELECT key FROM app_settings WHERE starts_with(key, ${P})`)).map((r) => r.key));
    const RealDate = Date;
    const realNow = T.sessionClock.now;
    T.sessionClock.now = () => RealDate.now();
    globalThis.Date = class extends RealDate {
      constructor(...a: unknown[]) {
        super(...((a.length ? a : [RealDate.now() - 5 * HOUR]) as [number]));
      }
      static now() {
        return RealDate.now() - 5 * HOUR;
      }
    } as DateConstructor;
    try {
      assert.deepEqual(got(await signOut(s)), DONE);
    } finally {
      globalThis.Date = RealDate;
      T.sessionClock.now = realNow;
    }
    const made = (await rows(sql`SELECT key, abs(extract(epoch FROM now() - updated_at))::int AS off FROM app_settings WHERE starts_with(key, ${P})`)).filter((r) => !before.has(r.key));
    assert.equal(made.length, 1);
    assert.ok(Number(made[0].off) < 60, `dated by the database clock (off by ${String(made[0].off)} s)`);
    await db.execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES
      (${`${P}old`}, '1', now() - interval '13 hours 1 minute'),
      (${`${P}recent`}, '1', now() - interval '12 hours 59 minutes'),
      ('mock_other_setting', '1', now() - interval '30 days')`);
    await E.sweepEndedSessions();
    const left = (await rows(sql`SELECT key FROM app_settings WHERE key IN (${`${P}old`}, ${`${P}recent`}, 'mock_other_setting') ORDER BY key`)).map((r) => r.key);
    assert.deepEqual(left, [`${P}recent`, "mock_other_setting"]);
    console.log("ok: a sign-out sweeps; rows are swept after 13 h, this prefix only; dated by the database clock");
  }

  // ── 8. The account the page was opened with ────────────────────────────
  {
    const s = await session();
    for (const route of [account, renew]) {
      assert.equal((await route(s, { "x-cc-expected-account": LEADS })).status, 200, "the same account");
      for (const other of [OTHER, RECEPTION]) {
        assert.deepEqual(got(await route(s, { "x-cc-expected-account": other })), { status: 409, json: { error: "account_changed" } });
      }
      assert.deepEqual(got(await route("", { "x-cc-expected-account": LEADS })), SIGNED_OUT, "it never stands in for a session");
    }
    console.log("ok: x-cc-expected-account is compared, never used to choose");
  }

  // ── 9. The limits count per visitor ────────────────────────────────────
  {
    // A valid relay pair names one client IP for everyone: it must not count.
    const from = (ip: string) => ({ ...HOSTILE["valid relay to reception"], "x-real-ip": "203.0.113.98", "x-cc-visitor-ip": ip });
    for (let i = 0; i < 10; i++) assert.deepEqual(got(await signIn("limited@example.com", `wrong-pass-${i}`, from("192.0.2.1"))), REFUSED);
    const limited = await signIn("limited@example.com", P_LEADS, from("192.0.2.1"));
    assert.deepEqual({ ...got(limited), retryAfter: limited.retryAfter }, { status: 429, json: { error: "rate_limited" }, retryAfter: "60" });
    for (let i = 0; i < 10; i++) assert.deepEqual(got(await signIn("nobody-limited@example.com", `wrong-pass-${i}`, from("192.0.2.3"))), REFUSED);
    assert.deepEqual(got(await signIn("nobody-limited@example.com", P_LEADS, from("192.0.2.3"))), got(limited), "an unknown address is limited alike");
    assert.equal((await signIn("limited@example.com", P_LEADS, from("192.0.2.2"))).status, 200, "another visitor has their own counter");
    console.log("ok: 429 + Retry-After 60 after 10 failures of one visitor; another visitor is not affected");
  }

  // ── 9b. An admin's right password is an unverified account's, in full ──
  {
    const trace = async (uid: string, email: string, ip: string) => {
      const realCompare = credentialsDeps.compare;
      let compares = 0;
      credentialsDeps.compare = (p, x) => {
        compares += 1;
        return realCompare(p, x);
      };
      const events = async () => (await rows(sql`SELECT event, level, message FROM events WHERE user_id = ${uid} ORDER BY created_at, event`)).map((r) => `${String(r.event)}/${String(r.level)}/${String(r.message)}`);
      const failures = async () => Number((await rows(sql`SELECT value::jsonb ->> 'n' AS n FROM app_settings WHERE key = ${`sign_in_limit:day:${uid}`}`))[0]?.n ?? 0);
      const [e0, f0] = [(await events()).length, await failures()];
      const answers = [];
      const statements = [];
      for (let i = 0; i < 11; i++) {
        const a = await signIn(email, P_LEADS, { "x-cc-visitor-ip": ip });
        answers.push(got(a));
        statements.push(a.statements.map((x) => x.text));
      }
      credentialsDeps.compare = realCompare;
      return { answers, statements, compares, failures: (await failures()) - f0, events: (await events()).slice(e0) };
    };
    const admin = await trace(ADMIN, "admin@example.com", "192.0.2.21");
    const unverified = await trace(UNVERIFIED, "unverified@example.com", "192.0.2.22");
    assert.deepEqual(admin.answers, [...Array(10).fill(REFUSED), { status: 429, json: { error: "rate_limited" } }], "every try stays counted");
    assert.equal(admin.compares, 10, "one compare per try, none once limited");
    assert.equal(admin.failures, 10, "ten failures of the account today");
    assert.equal(admin.events.length, 11);
    assert.ok(!admin.events.some((e) => e.startsWith("login_success")), "never a login_success");
    assert.deepEqual(admin, unverified, "the same answers, statements, compares, counters and events");
    const all = await rows(sql`SELECT 1 FROM events WHERE user_id = ${ADMIN} AND event = 'login_success'`);
    assert.equal(all.length, 0, "no login_success for the admin in the whole run");
    console.log("ok: an admin's right password: the path of an unverified account (answers, statements, compares, counters, events)");
  }

  // ── 9c. A NUL character: a wrong address, counted ──────────────────────
  {
    const twice = `${P_LEADS}\0${P_LEADS}`;
    for (const [why, email, password, ip] of [
      ["in the address", `${EMAIL}\0`, P_LEADS, "192.0.2.31"],
      ["in the password", EMAIL, twice, "192.0.2.32"],
    ]) {
      for (let i = 0; i < 10; i++) assert.deepEqual(got(await signIn(email, password, { "x-cc-visitor-ip": ip })), REFUSED, `NUL ${why}`);
      const a = await signIn(email, password, { "x-cc-visitor-ip": ip });
      assert.deepEqual({ ...got(a), retryAfter: a.retryAfter }, { status: 429, json: { error: "rate_limited" }, retryAfter: "60" }, `NUL ${why}: counted`);
    }
    console.log("ok: a NUL character in the address or the password: 401, counted, never a 503");
  }

  // ── 10. Nothing personal or secret is printed or kept ──────────────────
  {
    const out = printed.join("\n");
    assert.ok(out.includes("login_success") && out.includes("login_failed"), "control: the printed lines were captured");
    const stored = JSON.stringify([await rows(sql`SELECT key, value FROM app_settings`), await rows(sql`SELECT message, metadata FROM events`)]);
    for (const [where, text] of [["printed", out], ["stored", stored]]) {
      for (const secret of secretsUsed) assert.ok(!text.includes(secret), `a secret, password or token is ${where}`);
      assert.doesNotMatch(text, /@example\.com|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|\$2[aby]\$/, `an address, IP or hash is ${where}`);
    }
    console.log(`ok: ${printed.length} printed lines and every stored row: no token, password, address or IP`);
  }
  assert.equal(await otherSites(), untouched, "no row of another site was written, in the whole run");
  console.log("call-centres-session-db: all assertions passed");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

// The sign-up, code, password and reset routes of the internal call-centres
// API on a THROWAWAY Postgres: the real exported handlers, the real deps,
// limiter, bcrypt, tokens and e-mails. The e-mail provider is a double of its
// HTTP endpoint: what would be sent is read there, nothing leaves. The same
// address holds an account on the other sites, and every call carries a
// hostile Host, browser cookie and relay headers; the ambient request state
// (auth.ts, next/headers) says "reception" too, and is counted. Every
// statement sent to the database is recorded: none names another site.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-signup-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com,
// documentation IPs). Never prints a token, a code or a hash.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

const url = process.env.CALL_CENTRES_SIGNUP_DB_URL;
if (!url) {
  console.log("skip: call-centres sign-up DB part (no CALL_CENTRES_SIGNUP_DB_URL — see scripts/call-centres-signup-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
type Ambient = { session: { user: { id: string } } | null; headers: Record<string, string>; reads: string[] };
const ambient = (globalThis as unknown as { __ccAmbient?: Ambient }).__ccAmbient!;
if (!ambient) throw new Error("module hooks missing: run through scripts/call-centres-signup-db.sh");

// The provider's endpoint, answered here. Any other address is refused.
type Mail = { from: string; to: string[]; subject: string; text: string; html: string };
let mails: Mail[] = [];
const PROVIDER = "https://mail-provider.example.com";
globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
  if (String(input) !== `${PROVIDER}/emails`) throw new Error("network is disabled in this test");
  mails.push(JSON.parse(String(init?.body)) as Mail);
  return new Response(JSON.stringify({ id: "mock-mail" }), { status: 200, headers: { "content-type": "application/json" } });
}) as typeof fetch;

const SECRET = "mock-secret-0123456789-0123456789-abc";
const RELAY = "mock-relay-secret";
const FROM = "Mock Leads <mock-leads@example.com>";
const ORIGIN = "https://leads.example.com";
Object.assign(process.env, {
  DATABASE_URL: url,
  AUTH_SECRET: "db-test-secret-not-a-real-one",
  TRIAL_EMAIL_KEY: randomBytes(32).toString("hex"),
  CALL_CENTRES_API_SECRET: SECRET,
  SITES_LIVE: "leads",
  SITE_HOSTS: "reception=app.example.com;leads=leads.example.com;vox=vox.example.com",
  SITE_PROXY_SECRET: RELAY,
  RESEND_BASE_URL: PROVIDER,
  RESEND_API_KEY: "mock-key-not-a-real-one",
  EMAIL_FROM: "Mock Reception <mock-reception@example.com>",
  EMAIL_FROM_VOX: "Mock Vox <mock-vox@example.com>",
  EMAIL_FROM_LEADS: FROM,
});

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const HOSTILE: Record<string, Record<string, string>> = {
  "reception host": { host: "app.example.com", "x-forwarded-host": "app.example.com", "x-tamara-site": "reception" },
  "vox host": { host: "vox.example.com", "x-forwarded-host": "vox.example.com", "x-tamara-site": "vox" },
  "valid relay to reception": { host: "leads.example.com", "x-tamara-site-host": "app.example.com", "x-tamara-site-proxy-secret": RELAY, "x-tamara-client-ip": "203.0.113.99" },
  "refused relay": { host: "app.example.com", "x-tamara-site-host": "vox.example.com", "x-tamara-site-proxy-secret": "wrong", "x-tamara-client-ip": "203.0.113.99" },
};
const COOKIE = { cookie: "__Secure-authjs.session-token=mock; authjs.session-token=mock; NEXT_LOCALE=he" };
const ELSEWHERE = [id(0xe01), id(0xe02)];
// Not written whole: the reset PAGE's path has one home (site7-reset-page-headers.test.ts).
const RESET = ["reset", "password"].join("-");
const PASS = "a-first-pass-123";
const PASS_2 = "a-second-pass-456";

type Row = Record<string, unknown>;
type Answer = { status: number; json: Row; retryAfter: string | null; statements: { text: string; params: unknown[] }[]; mails: Mail[] };

async function main() {
  const { NextRequest } = await import("next/server");
  const bcrypt = (await import("bcryptjs")).default;
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const T = await import("../../lib/call-centres-api/session-token");
  const v = await import("../../lib/verification-limits/deps");
  const p = await import("../../lib/password-reset/deps");
  const { codeCompare } = await import("../../lib/verify-code");
  const { issueSetupToken } = await import("../../lib/auth/signup-setup");
  const { signupAlertDeps } = await import("../../lib/auth/provision-tenant");
  const { hashResetToken, newResetToken, RESET_PASSWORD_PATH } = await import("../../lib/password-reset/policy");
  signupAlertDeps.alert = async () => {};
  const V1 = "../../app/api/internal/call-centres/v1";
  type Handler = (req: InstanceType<typeof NextRequest>) => Promise<Response>;
  const handlers: Record<string, Handler> = {};
  for (const r of ["sign-up", "resend-code", "verify-code", "set-password", "forgot-password", RESET, "sign-in"]) {
    handlers[r] = ((await import(`${V1}/auth/${r}/route`)) as { POST: Handler }).POST;
  }
  const accountRoute = ((await import(`${V1}/account/route`)) as { GET: Handler }).GET;

  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  let recorded: Answer["statements"] | null = null;
  const client = (db as unknown as { session: { client: { options: { debug: unknown } } } }).session.client;
  client.options.debug = (_c: number, text: string, params: unknown[]) => recorded?.push({ text, params });

  const printed: string[] = [];
  const consoles = ["log", "warn", "error", "info"] as const;
  const original = consoles.map((k) => console[k]);
  const quiet = async <R>(f: () => Promise<R>): Promise<R> => {
    consoles.forEach((k) => (console[k] = (...a: unknown[]) => void printed.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "))));
    try {
      return await f();
    } finally {
      consoles.forEach((k, i) => (console[k] = original[i]));
    }
  };

  const secretsUsed = new Set<string>([SECRET, PASS, PASS_2]);
  let hostile = HOSTILE["reception host"];
  let ipSeq = 0;
  const freshIp = () => `2001:db8::${(++ipSeq).toString(16)}`;
  let usersStatements = 0;
  const call = async (name: string, body: unknown, headers: Record<string, string> = {}): Promise<Answer> => {
    const all: Record<string, string> = { "x-cc-secret": SECRET, "x-cc-visitor-ip": freshIp(), ...COOKIE, ...hostile, ...headers };
    ambient.headers = all;
    ambient.session = { user: { id: ELSEWHERE[0] } };
    ambient.reads = [];
    mails = [];
    recorded = [];
    const get = name === "account";
    const res = await quiet(() =>
      (get ? accountRoute : handlers[name])(
        new NextRequest(`https://${all.host}/api/internal/call-centres/v1/${get ? name : `auth/${name}`}?site=reception&door=reception`, {
          method: get ? "GET" : "POST",
          headers: all,
          ...(get ? {} : { body: JSON.stringify(body) }),
        }),
      ),
    );
    const statements = recorded;
    recorded = null;
    assert.deepEqual(ambient.reads, [], `${name}: neither the browser session nor the ambient headers are read`);
    for (const s of statements) {
      const params = s.params.map(String);
      assert.ok(!params.includes("reception") && !params.includes("vox"), `${name}: no other site is asked: ${s.text}`);
      assert.ok(!ELSEWHERE.some((x) => params.includes(x)), `${name}: no other site's account is named`);
      if (/\b(from|join|update|into)\s+"?users\b/i.test(s.text)) usersStatements += 1;
      if (/\busers\b/i.test(s.text) && /"?email"?\)? = \$/i.test(s.text)) assert.ok(params.includes("leads"), `${name}: an address is read on the call-centres site`);
    }
    for (const m of mails) {
      assert.equal(m.from, FROM, `${name}: this site's sender`);
      for (const link of m.text.match(/https?:\/\/\S+/g) ?? []) assert.ok(link.startsWith(`${ORIGIN}/`), `${name}: a link of this site`);
      assert.doesNotMatch(m.html, /https?:\/\/(?!leads\.example\.com\/)/, `${name}: links of this site only`);
    }
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("set-cookie"), null, `${name}: no cookie`);
    return { status: res.status, json: JSON.parse(await res.text()) as Row, retryAfter: res.headers.get("retry-after"), statements, mails };
  };
  const got = (a: Answer) => ({ status: a.status, json: a.json });
  const DONE = { status: 200, json: {} };
  const refused = (error: string, status = 400) => ({ status, json: { error } });
  const secret = (s: string) => (secretsUsed.add(s), s);

  const user = async (email: string) => (await rows(sql`SELECT * FROM users WHERE email = ${email} AND site = 'leads'`))[0];
  const codeIn = (m: Mail) => secret(/\b\d{6}\b/.exec(m.text)![0]);
  const tokenIn = (m: Mail) => secret(new RegExp(`${ORIGIN}${RESET_PASSWORD_PATH.reception}#token=([A-Za-z0-9_-]{43})\\s`).exec(m.text)![1]);
  const signUp = (email: string, extra: Row = {}, headers = {}) => call("sign-up", { email, locale: "fr", site: "reception", ...extra }, headers);
  const verify = (email: string, code: string, headers = {}) => call("verify-code", { email, code, site: "reception" }, headers);
  const setPassword = (setup: unknown, password: unknown = PASS, headers = {}) =>
    call("set-password", { setup, password, site: "reception", timeZone: "America/New_York" }, headers);
  const setupFor = async (email: string): Promise<string> => {
    const up = await signUp(email);
    assert.deepEqual(got(up), DONE);
    const a = await verify(email, codeIn(up.mails[0]));
    assert.equal(a.status, 200);
    return secret(a.json.setup as string);
  };
  const sessionWorks = async (session: string) => call("account", undefined, { "x-cc-session": session });
  const signIn = (email: string, password: string) => call("sign-in", { email, password });

  // The address of the first journeys has an account on both other sites.
  const EMAIL = "same@example.com";
  const elsewhereHash = await bcrypt.hash("elsewhere-pass-123", 4);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale, display_name) VALUES
    (${ELSEWHERE[0]}, ${EMAIL}, ${elsewhereHash}, 'user', true, 'reception', 'he', 'Mock Reception Co'),
    (${ELSEWHERE[1]}, ${EMAIL}, ${elsewhereHash}, 'user', false, 'vox', 'en', 'Mock Vox Co')`);
  const otherSites = async () => JSON.stringify(await rows(sql`SELECT u.*, u.xmin::text AS x FROM users u WHERE site <> 'leads' ORDER BY id`));
  const untouched = await otherSites();

  // ── 1. The whole way, on hostile requests ──────────────────────────────
  for (const [why, headers] of Object.entries(HOSTILE)) {
    hostile = headers;
    await db.execute(sql`DELETE FROM users WHERE site = 'leads'`);
    await db.execute(sql`DELETE FROM app_settings WHERE starts_with(key, 'rate_limit:')`);

    const up = await signUp(EMAIL, { locale: "en" });
    assert.deepEqual(got(up), DONE, why);
    assert.equal(up.mails.length, 1);
    assert.deepEqual(up.mails[0].to, [EMAIL]);
    const names = (m: Mail, line: string) => assert.ok(m.text.includes(line) && m.html.includes(line), `${why}: ${line}`);
    names(up.mails[0], "This code is for creating your account on leads.example.com.");
    let u = await user(EMAIL);
    assert.deepEqual([u.email_verified, u.password_hash, u.locale, u.door], [false, "", "en", "sales"], why);

    // A code again: the first one stops working.
    await db.execute(sql`UPDATE email_verifications SET created_at = now() - interval '2 minutes' WHERE user_id = ${u.id as string}`);
    const again = await call("resend-code", { email: EMAIL, site: "vox" });
    assert.deepEqual(got(again), DONE, why);
    assert.equal(again.mails.length, 1);
    names(again.mails[0], "This code is for creating your account on leads.example.com.");
    const [first, second] = [codeIn(up.mails[0]), codeIn(again.mails[0])];
    if (first !== second) assert.deepEqual(got(await verify(EMAIL, first)), refused("invalid_code"), why);
    const verified = await verify(EMAIL, second);
    assert.equal(verified.status, 200, why);
    assert.deepEqual(Object.keys(verified.json), ["setup"]);
    const setup = secret(verified.json.setup as string);
    assert.equal((await user(EMAIL)).email_verified, false, "the code alone verifies nothing");
    assert.deepEqual(got(await verify(EMAIL, second)), refused("invalid_code"), "a code is used once");

    // The password: the account is ready and signed in.
    const ready = await setPassword(setup);
    assert.equal(ready.status, 200, why);
    assert.deepEqual(Object.keys(ready.json).sort(), ["expiresAt", "session"]);
    const session = secret(ready.json.session as string);
    u = await user(EMAIL);
    assert.deepEqual([u.email_verified, u.time_zone, u.door, u.products], [true, "Europe/Paris", "sales", { base: "sales", addons: [] }], why);
    assert.deepEqual(got(await sessionWorks(session)), { status: 200, json: { id: u.id, email: EMAIL, displayName: "", locale: "en", timeZone: "Europe/Paris" } }, why);
    assert.deepEqual(got(await setPassword(setup)), refused("invalid_setup"), "a setup is used once");
    assert.equal((await signIn(EMAIL, PASS)).status, 200, why);

    // Forgotten: a link of this site, once; the session before is over.
    const forgot = await call("forgot-password", { email: EMAIL, site: "vox" });
    assert.deepEqual(got(forgot), DONE, why);
    assert.equal(forgot.mails.length, 1);
    assert.ok(forgot.mails[0].text.includes(`${ORIGIN}${RESET_PASSWORD_PATH.reception}#token=`), why);
    names(forgot.mails[0], "This link is for choosing a new password for your account on leads.example.com.");
    const token = tokenIn(forgot.mails[0]);
    assert.deepEqual(got(await call(RESET, { token, password: PASS_2, site: "vox" })), DONE, why);
    assert.deepEqual(got(await call(RESET, { token, password: PASS_2 })), refused("invalid_token"), "a token is used once");
    assert.deepEqual(got(await sessionWorks(session)), refused("signed_out", 401), why);
    assert.deepEqual(got(await signIn(EMAIL, PASS)), refused("invalid_credentials", 401), why);
    assert.equal((await signIn(EMAIL, PASS_2)).status, 200, why);
    assert.equal(await otherSites(), untouched, `${why}: no row of another site was written`);
  }
  hostile = HOSTILE["valid relay to reception"];
  assert.ok(usersStatements > 40, `control: the statements on users were seen (${usersStatements})`);
  console.log(`ok: ${Object.keys(HOSTILE).length} hostile header sets: sign-up → code → password → reset, this site's accounts, sender and links only`);

  // ── 2. One answer for every address ────────────────────────────────────
  {
    // The e-mail work runs after the answer: held back here, and run by hand.
    const work: (() => Promise<void>)[] = [];
    const deferring = [v.signupDeps, v.resendDeps, p.resetRequestDeps];
    const originals = deferring.map((d) => d.defer);
    deferring.forEach((d) => (d.defer = (task) => (work.push(task), true)));
    const realCompare = codeCompare.compare;
    let compares = 0;
    codeCompare.compare = (code, hash) => {
      compares += 1;
      return realCompare(code, hash);
    };
    const KINDS = ["unknown", "verified", "unverified", "google", "admin", "in-use", "elsewhere"] as const;
    // How many e-mails each address gets, once the answer is sent. An address
    // without an account gets one only from the sign-up that creates it.
    const SENT: Record<string, Record<(typeof KINDS)[number], number>> = {
      "sign-up": { unknown: 1, verified: 1, unverified: 1, google: 1, admin: 1, "in-use": 1, elsewhere: 1 },
      "resend-code": { unknown: 0, verified: 0, unverified: 1, google: 0, admin: 0, "in-use": 1, elsewhere: 0 },
      "verify-code": { unknown: 0, verified: 0, unverified: 0, google: 0, admin: 0, "in-use": 0, elsewhere: 0 },
      "forgot-password": { unknown: 0, verified: 1, unverified: 1, google: 1, admin: 1, "in-use": 1, elsewhere: 0 },
    };
    const hash = await bcrypt.hash(PASS, 4);
    for (const name of Object.keys(SENT)) {
      const seen = new Map<string, string[]>();
      for (const kind of KINDS) {
        const email = `${kind}.${name}@example.com`;
        const row = (site: string, verified: boolean, pw: string, role = "user", card: string | null = null) =>
          db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale, display_name, card_last4) VALUES (gen_random_uuid(), ${email}, ${pw}, ${role}, ${verified}, ${site}, 'fr', '', ${card})`);
        if (kind === "verified") await row("leads", true, hash);
        if (kind === "unverified") await row("leads", false, "");
        if (kind === "google") await row("leads", true, "");
        if (kind === "admin") await row("leads", true, hash, "admin");
        if (kind === "in-use") await row("leads", false, "", "user", "4242");
        if (kind === "elsewhere") await row("reception", true, hash);
        const others = await otherSites();
        compares = 0;
        const a = await call(name, { email, code: "000000", locale: "fr" });
        assert.deepEqual(a.mails, [], `${name}, ${kind}: nothing is sent before the answer`);
        const shape = JSON.stringify([a.status, a.json, a.retryAfter]);
        seen.set(shape, [...(seen.get(shape) ?? []), kind]);
        if (name === "verify-code") assert.equal(compares, 1, `${name}, ${kind}: one compare`);
        else {
          const texts = JSON.stringify(a.statements.map((s) => s.text));
          seen.set(texts, [...(seen.get(texts) ?? []), kind]);
        }
        mails = [];
        await quiet(async () => {
          for (const task of work.splice(0)) await task();
        });
        assert.equal(mails.length, SENT[name][kind], `${name}, ${kind}: e-mails`);
        for (const m of mails) {
          assert.deepEqual(m.to, [email]);
          assert.equal(m.from, FROM);
          assert.doesNotMatch(m.html + m.text, /https?:\/\/(?!leads\.example\.com\/)/);
          if (/#token=/.test(m.text)) tokenIn(m);
          else if (/\b\d{6}\b/.test(m.text)) codeIn(m);
        }
        assert.equal(await otherSites(), others, `${name}, ${kind}: other sites untouched`);
      }
      for (const [what, kinds] of seen) assert.deepEqual(kinds, [...KINDS], `${name}: the same for every address: ${what}`);
      assert.equal(seen.size, name === "verify-code" ? 1 : 2);
    }
    deferring.forEach((d, i) => (d.defer = originals[i]));
    codeCompare.compare = realCompare;
    await db.execute(sql`DELETE FROM users WHERE site = 'reception' AND email LIKE 'elsewhere.%'`);
    console.log(`ok: ${KINDS.length} kinds of address: the same answer and the same work before it; e-mails go to the address itself, after the answer`);
  }

  // ── 3. The password step ───────────────────────────────────────────────
  {
    const setup = await setupFor("steps@example.com");
    for (const [why, s] of [["none", undefined], ["malformed", "x"], ["unknown", "S".repeat(43)], ["not a string", 7], ["a NUL character", `${setup.slice(0, 42)}\0`]] as const) {
      assert.deepEqual(got(await setPassword(s)), refused("invalid_setup"), why);
    }
    const reception = secret(await issueSetupToken(ELSEWHERE[1], "vox"));
    assert.deepEqual(got(await setPassword(reception)), refused("invalid_setup"), "another site's");
    assert.deepEqual(got(await setPassword(setup, "1234567")), refused("too_short"));
    for (const password of [`${PASS}\0`, `\0${PASS}`, "abcd\0efgh"]) assert.deepEqual(got(await setPassword(setup, password)), refused("invalid_request"));
    assert.equal((await user("steps@example.com")).email_verified, false);

    // Two at once: one is used, and each answer holds its own account.
    const other = await setupFor("steps-other@example.com");
    const raw = (s: string) =>
      handlers["set-password"](new NextRequest(`${ORIGIN}/`, { method: "POST", headers: { "x-cc-secret": SECRET, "x-cc-visitor-ip": freshIp() }, body: JSON.stringify({ setup: s, password: PASS }) })).then(
        async (r) => ({ status: r.status, json: (await r.json()) as Row }),
      );
    const all = await quiet(() => Promise.all([raw(setup), raw(other), raw(setup)]));
    assert.deepEqual(all.map((a) => a.status).sort(), [200, 200, 400]);
    const sessions = all.filter((a) => a.status === 200).map((a) => secret(a.json.session as string));
    const emails = [];
    for (const s of sessions) emails.push((await sessionWorks(s)).json.email);
    assert.deepEqual(emails.sort(), ["steps-other@example.com", "steps@example.com"]);
    assert.equal((await sessionWorks((all[1].json.session as string))).json.email, "steps-other@example.com");
    console.log("ok: set-password: one refusal for every wrong setup, nothing used by a refused password; one use; each answer its own session");
  }

  // ── 4. The account is ready, the session is not ────────────────────────
  {
    const NO_SESSION = { status: 200, json: { session: null } };
    const a = await setupFor("no-session@example.com");
    const now = T.sessionClock.now;
    T.sessionClock.now = () => {
      throw new Error("no session now");
    };
    const r = await setPassword(a);
    T.sessionClock.now = now;
    assert.deepEqual(got(r), NO_SESSION);
    assert.equal((await signIn("no-session@example.com", PASS)).status, 200, "the new password signs in");

    // An account that may not act here.
    const b = await setupFor("becomes-admin@example.com");
    await db.execute(sql`UPDATE users SET role = 'admin' WHERE email = 'becomes-admin@example.com' AND site = 'leads'`);
    assert.deepEqual(got(await setPassword(b)), NO_SESSION);

    // The password changes right after it is set: the session is bound to the
    // one that was set here.
    const c = await setupFor("changes@example.com");
    const activate = v.setPasswordDeps.activate;
    v.setPasswordDeps.activate = async (...args) => {
      const done = await activate(...args);
      const keep = recorded;
      recorded = null;
      await db.execute(sql`UPDATE users SET password_hash = ${elsewhereHash} WHERE email = 'changes@example.com' AND site = 'leads'`);
      recorded = keep;
      return done;
    };
    const changed = await setPassword(c);
    v.setPasswordDeps.activate = activate;
    assert.deepEqual(got(changed), NO_SESSION);
    console.log("ok: the account ready without a session → { session: null }, and the new password signs in");
  }

  // ── 5. The reset ───────────────────────────────────────────────────────
  {
    const give = async (uid: string, age = sql`interval '30 minutes'`) => {
      const token = secret(newResetToken());
      await db.execute(sql`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (${uid}, ${hashResetToken(token)}, now() + ${age})
        ON CONFLICT (user_id) WHERE used_at IS NULL DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`);
      return token;
    };
    const reset = (token: unknown, password: unknown = PASS_2) => call(RESET, { token, password, newPassword: "never-read-123" });
    const uid = (await user("steps@example.com")).id as string;
    for (const [why, token] of [
      ["none", undefined],
      ["malformed", "x"],
      ["unknown", "T".repeat(43)],
      ["expired", await give(uid, sql`interval '-1 second'`)],
      ["another site's", await give(ELSEWHERE[0])],
    ]) {
      assert.deepEqual(got(await reset(token)), refused("invalid_token"), why);
    }
    const token = await give(uid);
    assert.deepEqual(got(await reset(token, "1234567")), refused("too_short"));
    for (const password of [`${PASS_2}\0`, "abcd\0efgh"]) assert.deepEqual(got(await reset(token, password)), refused("invalid_request"));
    assert.equal((await signIn("steps@example.com", PASS)).status, 200, "nothing changed so far");
    assert.deepEqual(got(await reset(token)), DONE);
    assert.equal((await signIn("steps@example.com", PASS_2)).status, 200, "the password sent as `password`");

    // It verifies the address too; the zone is written when none is stored.
    for (const [email, inUse, stored, want] of [
      ["lost-code@example.com", false, null, "Europe/Paris"],
      ["in-use@example.com", true, null, "Europe/Paris"],
      ["in-use-zone@example.com", true, "Asia/Jerusalem", "Asia/Jerusalem"],
    ] as const) {
      assert.deepEqual(got(await signUp(email)), DONE);
      await db.execute(sql`UPDATE users SET time_zone = ${stored}, card_last4 = ${inUse ? "4242" : null} WHERE email = ${email} AND site = 'leads'`);
      const forgot = await call("forgot-password", { email });
      assert.deepEqual(got(await reset(tokenIn(forgot.mails[0]))), DONE);
      const u = await user(email);
      assert.deepEqual([u.email_verified, u.time_zone], [true, want], email);
      assert.equal((await signIn(email, PASS_2)).status, 200, email);
    }
    console.log("ok: reset: one refusal for every wrong token; verifies the address; the zone written when none is stored");
  }

  // ── 6. The language ────────────────────────────────────────────────────
  for (const [locale, want] of [["en", "en"], ["fr", "fr"], ["he", "fr"], ["EN", "fr"], [undefined, "fr"], [["en"], "fr"], ["en\0", "fr"]] as const) {
    const email = `locale-${String(want)}-${ipSeq}@example.com`;
    const up = await signUp(email, { locale });
    assert.deepEqual(got(up), DONE);
    codeIn(up.mails[0]);
    assert.equal((await user(email)).locale, want, JSON.stringify(locale));
  }
  console.log("ok: the language is fr or en, fr for anything else");

  // ── 7. A NUL character in the address ──────────────────────────────────
  {
    const before = Number((await rows(sql`SELECT count(*)::int AS n FROM users`))[0].n);
    for (const email of ["steps@example.com\0", "\0steps@example.com", "ste\0ps@example.com"]) {
      for (const [name, want] of [["sign-up", refused("invalid_email")], ["forgot-password", refused("invalid_email")], ["resend-code", DONE], ["verify-code", refused("invalid_code")]] as const) {
        const a = await call(name, { email, code: "000000", locale: "fr" });
        assert.deepEqual(got(a), want, name);
        assert.deepEqual(a.mails, [], name);
        assert.ok(!a.statements.some((s) => /\busers\b/.test(s.text)), `${name}: no account is looked up`);
      }
    }
    assert.equal(Number((await rows(sql`SELECT count(*)::int AS n FROM users`))[0].n), before);
    const from = { "x-cc-visitor-ip": "192.0.2.41" };
    for (let i = 0; i < 10; i++) assert.deepEqual(got(await verify("steps@example.com\0", "000000", from)), refused("invalid_code"));
    assert.equal((await verify("steps@example.com\0", "000000", from)).status, 429, "counted as any try");
    // In the code: a wrong code.
    assert.deepEqual(got(await verify("nobody@example.com", "123\u0000456")), refused("invalid_code"));
    console.log("ok: an address with a NUL character: each route's usual answer, no lookup, no e-mail; a try of a code is counted");
  }

  // ── 8. The limits, per visitor ─────────────────────────────────────────
  {
    await db.execute(sql`DELETE FROM app_settings WHERE starts_with(key, 'rate_limit:')`);
    for (const [name, body, allowed] of [
      ["sign-up", (i: number) => ({ email: `limit-${i}@example.com`, locale: "fr" }), 5],
      ["resend-code", (i: number) => ({ email: `nobody-${i}@example.com` }), 20],
      ["verify-code", (i: number) => ({ email: `nobody-${i}@example.com`, code: "000000" }), 10],
      ["set-password", () => ({ setup: "x", password: PASS }), 20],
      ["forgot-password", (i: number) => ({ email: `nobody-${i}@example.com` }), 10],
      [RESET, () => ({ token: "x", password: PASS }), 20],
    ] as const) {
      const first = { "x-cc-visitor-ip": "192.0.2.51" };
      for (let i = 0; i < allowed; i++) {
        const a = await call(name, body(i), first);
        assert.notEqual(a.status, 429, `${name}: try ${i + 1}`);
        a.mails.forEach(codeIn);
      }
      const a = await call(name, body(allowed), { "x-cc-visitor-ip": "::ffff:192.0.2.51" });
      assert.deepEqual(got(a), refused("rate_limited", 429), name);
      // The limit's own delay (an hour's); the shared sign-up gives none.
      if (name === "sign-up") assert.equal(a.retryAfter, "60");
      else assert.ok(/^\d+$/.test(a.retryAfter ?? "") && Number(a.retryAfter) > 60 && Number(a.retryAfter) <= 3600, `${name}: Retry-After ${a.retryAfter}`);
      const next = await call(name, body(allowed + 1), { "x-cc-visitor-ip": "192.0.2.52" });
      assert.notEqual(next.status, 429, `${name}: another visitor has their own counter`);
      next.mails.forEach(codeIn);
    }
    console.log("ok: 429 + Retry-After on the six routes; another visitor is not affected");
  }

  // ── 9. The database fails ──────────────────────────────────────────────
  {
    const UNAVAILABLE = refused("unavailable", 503);
    const setup = await setupFor("database@example.com");
    await db.execute(sql.raw(`ALTER TABLE users RENAME TO users_away`));
    for (const [name, body] of [
      ["resend-code", { email: "database@example.com" }],
      ["verify-code", { email: "database@example.com", code: "000000" }],
      ["set-password", { setup, password: PASS }],
      ["forgot-password", { email: "database@example.com" }],
      [RESET, { token: "T".repeat(43), password: PASS }],
    ] as const) {
      assert.deepEqual(got(await call(name, body)), UNAVAILABLE, name);
    }
    await db.execute(sql.raw(`ALTER TABLE users_away RENAME TO users`));
    assert.equal((await setPassword(setup)).status, 200, "a setup is not used up by a failure");
    console.log("ok: a database failure → 503, and the setup can be used again");
  }

  // ── 10. Nothing personal or secret is printed or kept ──────────────────
  {
    const out = printed.join("\n");
    for (const event of ["signup_verified", "verify_failed", "password_reset_sent", "verification_email_sent", "signup_owner_notice_sent"]) assert.ok(out.includes(event), `control: ${event} was captured`);
    const stored = JSON.stringify([await rows(sql`SELECT key, value FROM app_settings`), await rows(sql`SELECT message, metadata FROM events`), await rows(sql`SELECT * FROM password_resets`)]);
    for (const [where, text] of [["printed", out], ["stored", stored]]) {
      for (const s of secretsUsed) {
        if (/^\d{6}$/.test(s)) assert.doesNotMatch(text, new RegExp(`(?<![\\w-])${s}(?![\\w-])`), `a code is ${where}`);
        else assert.ok(!text.includes(s), `a secret, password or token is ${where}`);
      }
      assert.doesNotMatch(text, /@example\.com|192\.0\.2\.|2001:db8|203\.0\.113\.|\$2[aby]\$/, `an address, IP or hash is ${where}`);
    }
    console.log(`ok: ${printed.length} printed lines and every stored row: no token, code, password, address or IP`);
  }
  assert.equal(await otherSites(), untouched, "no row of another site was written, in the whole run");
  console.log("call-centres-signup-db: all assertions passed");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });

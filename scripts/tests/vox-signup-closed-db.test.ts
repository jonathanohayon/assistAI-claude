// Vox sign-up closed, END TO END, against a THROWAWAY Postgres: the REAL vox
// sign-up server action (app/vox-site/[locale]/auth-actions.ts
// voxSignUpAction) with the REAL handler (signupWithEmail) and the REAL deps
// (lib/verification-limits/deps.ts signupDeps: rate limiter, lookup,
// provisioning, codes, logger). next/headers is swapped by
// scripts/tests/fixtures/site3-auth (headers() = the vox request being
// driven, every cookies().set recorded). Only the outbound senders are fakes
// that record their calls (the verification e-mail, the owner notice, the
// admin alert): nothing is ever sent.
//
// The request is a vox request: Host = the vox entry of a mock SITE_HOSTS,
// resolved by the real resolveSite (lib/site-resolve.ts), and x-tamara-site =
// that resolved site, as proxy.ts sets it.
//
// With EMAIL_FROM_VOX UNSET:
//   1. a NEW address and an EXISTING VERIFIED vox address → the SAME action
//      state ({ error: "signup_unavailable" } + the address typed), no
//      redirect; rendered by the vox sign-up form, it shows the vox copy's
//      sentence « Les inscriptions ouvrent très bientôt. » (info tone);
//   2. no Set-Cookie (cookies().set never called: no session);
//   3. every public table md5-identical before / after, EXCEPT the rate
//      limiter's rows (app_settings rate_limit:*, the sign-up is counted
//      before the check, by design) and the events log, whose only new rows
//      are the handler's own "signup_sender_missing" audit lines (asserted);
//   4. no verification e-mail, no owner notice.
// Then EMAIL_FROM_VOX SET (mock): the same NEW address → the neutral
// check-inbox redirect and one (fake) e-mail: the guard opens, so the test
// above is not vacuous.
//
// Plain `npm test` skips it. Run it with:  bash scripts/vox-signup-closed-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const url = process.env.VOX_SIGNUP_CLOSED_DB_URL;
if (!url) {
  console.log("skip: vox-signup-closed DB suite (no VOX_SIGNUP_CLOSED_DB_URL — see scripts/vox-signup-closed-db.sh)");
  process.exit(0);
}
const dbHost = new URL(url).hostname;
if (dbHost !== "127.0.0.1" && dbHost !== "localhost") throw new Error(`refusing non-local database host ${dbHost}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM|ADMIN_ALERT/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __site3AuthHooks?: boolean }).__site3AuthHooks) throw new Error("run with --import scripts/tests/fixtures/site3-auth/hooks.mjs");
process.env.DATABASE_URL = url;
process.env.SITE_HOSTS = "reception=app.example.com;leads=leads.example.com;vox=vox.example.com";
delete process.env.SITE_PROXY_SECRET;
delete process.env.SITES_LIVE;

const VOX_HOST = "vox.example.com";
const VOX_FROM = "Vox Tamara <noreply@vox.example.com>";
const NEW_ADDRESS = "new-visitor@example.com";
const EXISTING_ADDRESS = "vox-owner@example.com";
const CLOSED_SENTENCE = "Les inscriptions ouvrent très bientôt.";

async function main() {
  const { sql } = await import("drizzle-orm");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { getURLFromRedirectError } = await import("next/dist/client/components/redirect");
  const { isRedirectError } = await import("next/dist/client/components/redirect-error");
  const { db } = await import("../../lib/db");
  const { resolveSite } = await import("../../lib/site-resolve");
  const { SITE_HEADER } = await import("../../lib/site-from-headers");
  const { siteEmailDeps } = await import("../../lib/site-email");
  const { signupDeps } = await import("../../lib/verification-limits/deps");
  const { checkInboxPath } = await import("../../lib/auth/check-inbox");
  const { voxSignUpAction } = await import("../../app/vox-site/[locale]/auth-actions");
  const { SIGNUP_UNAVAILABLE } = await import("../../components/vox/auth-state");
  const { SignUpForm } = await import("../../components/vox/SignUpForm");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { VOX_MESSAGES, voxMessages } = await import("../../components/vox/i18n");
  const g = globalThis as { __site3Headers?: Headers; __site3CookieSets?: { name: string }[] };

  // ── The fakes: the outbound senders only, each recording its calls ──────
  const sent: string[] = [];
  const notices: string[] = [];
  const alerts: string[] = [];
  signupDeps.send = async (to: string) => {
    sent.push(to);
    return { ok: true };
  };
  signupDeps.sendOwnerNotice = async (to: string) => {
    notices.push(to);
    return { ok: true };
  };
  siteEmailDeps.alert = async (a) => {
    alerts.push(a.key);
    return true;
  };
  siteEmailDeps.log = () => {};

  // ── The vox request: the real resolveSite on the Host, as the proxy does ─
  const voxRequest = (ip: string) => {
    const h = new Headers({ host: VOX_HOST, "x-real-ip": ip });
    const site = resolveSite(h).site;
    assert.equal(site, "vox", "the mock vox host resolves to vox");
    h.set(SITE_HEADER, site);
    return h;
  };
  // One action call inside that request; the cookie store it writes to is recorded.
  type Run = { state?: unknown; redirect?: string; cookieSets: { name: string }[] };
  const submit = async (email: string, ip: string): Promise<Run> => {
    const fd = new FormData();
    fd.set("email", email);
    const cookieSets: { name: string }[] = [];
    g.__site3Headers = voxRequest(ip);
    g.__site3CookieSets = cookieSets;
    try {
      return { state: await voxSignUpAction("fr", {}, fd), cookieSets };
    } catch (e) {
      if (isRedirectError(e)) return { redirect: getURLFromRedirectError(e), cookieSets };
      throw e;
    } finally {
      g.__site3Headers = undefined;
      g.__site3CookieSets = undefined;
    }
  };

  // ── DB helpers: md5 of every public table ───────────────────────────────
  type Row = Record<string, unknown>;
  const rows = async (q: ReturnType<typeof sql>) => {
    const r = (await db.execute(q)) as unknown as Row[] | { rows: Row[] };
    return Array.isArray(r) ? r : r.rows;
  };
  const tables = (await rows(sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'events' ORDER BY 1`)).map((r) => String(r.table_name));
  for (const t of ["users", "agent_configs", "account_product_trials", "email_verifications", "app_settings"]) assert.ok(tables.includes(t), `table ${t} exists`);
  // Excluded, on purpose: the limiter's rows (app_settings rate_limit:*: the
  // sign-up is counted BEFORE the sender check, it caps probing from one IP)
  // and the events log (checked separately below: only the audit lines).
  const snapshot = async () => {
    const out: Record<string, string> = {};
    for (const t of tables) {
      const where = t === "app_settings" ? sql.raw(`WHERE key NOT LIKE 'rate_limit:%'`) : sql.raw("");
      const [r] = await rows(sql`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) AS h FROM (SELECT * FROM ${sql.identifier(t)} ${where}) x`);
      out[t] = `${r.n}:${r.h}`;
    }
    return out;
  };
  const eventCount = async () => Number((await rows(sql`SELECT count(*)::int AS n FROM events`))[0].n);
  const eventsSince = async (n: number) =>
    (await rows(sql`SELECT event FROM events ORDER BY created_at, id OFFSET ${n}`)).map((r) => String(r.event));
  const userCount = async (email: string) =>
    Number((await rows(sql`SELECT count(*)::int AS n FROM users WHERE site = 'vox' AND lower(email) = ${email}`))[0].n);

  // ── Setup: an EXISTING VERIFIED vox account (through the real provisioning) ─
  assert.equal(process.env.EMAIL_FROM_VOX, undefined);
  await signupDeps.provision({ email: EXISTING_ADDRESS, locale: "fr", door: undefined as never, site: "vox" });
  await db.execute(sql`UPDATE users SET email_verified = true, password_hash = 'mock-hash-not-a-password' WHERE site = 'vox' AND email = ${EXISTING_ADDRESS}`);
  assert.equal(await userCount(EXISTING_ADDRESS), 1);
  assert.equal(await userCount(NEW_ADDRESS), 0);

  // ── 1-4. EMAIL_FROM_VOX unset ───────────────────────────────────────────
  const before = await snapshot();
  const events0 = await eventCount();
  const fresh = await submit(NEW_ADDRESS, "203.0.113.10");
  const existing = await submit(EXISTING_ADDRESS, "203.0.113.11");

  // 1. The same state, and the sentence it renders.
  assert.equal(fresh.redirect, undefined, "new: no redirect (no check-inbox while closed)");
  assert.equal(existing.redirect, undefined, "existing: no redirect");
  assert.deepEqual(fresh.state, { error: SIGNUP_UNAVAILABLE, email: NEW_ADDRESS });
  assert.deepEqual(existing.state, { error: SIGNUP_UNAVAILABLE, email: EXISTING_ADDRESS });
  const withoutEmail = (s: unknown) => Object.fromEntries(Object.entries(s as Record<string, unknown>).filter(([k]) => k !== "email"));
  assert.deepEqual(withoutEmail(fresh.state), withoutEmail(existing.state), "the SAME state but the address typed (echoed back into the field)");

  const copy = VOX_MESSAGES.fr.Vox.auth.signUp.unavailable;
  assert.equal(copy, CLOSED_SENTENCE, "the vox copy (messages/vox/fr.json) is the sentence asked for");
  const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  const h = createElement as unknown as (type: unknown, props?: object | null, ...children: unknown[]) => ReturnType<typeof createElement>;
  const render = (state: unknown) =>
    renderToStaticMarkup(
      h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: "fr", messages: voxMessages("fr") }, h(SignUpForm, { action: async (s: unknown) => s, initial: state }))),
    );
  const text = (html: string) =>
    html
      .replace(/<[^>]*>/g, " ")
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ");
  const freshHtml = render(fresh.state);
  const existingHtml = render(existing.state);
  assert.ok(text(freshHtml).includes(CLOSED_SENTENCE), `the visible text shows « ${CLOSED_SENTENCE} »`);
  assert.match(freshHtml, /<p role="status" class="vx-auth__notice">Les inscriptions ouvrent très bientôt\.<\/p>/, "a calm info line (role status)");
  assert.doesNotMatch(freshHtml, /vx-auth__notice--error|role="alert"/, "never the red error style");
  assert.equal(freshHtml.split(NEW_ADDRESS).join("@"), existingHtml.split(EXISTING_ADDRESS).join("@"), "the two pages are identical but the address typed");
  console.log(`ok: 1. a NEW and an EXISTING VERIFIED vox address → the same state { error: "signup_unavailable" }, rendered « ${CLOSED_SENTENCE} » (info tone), no redirect`);

  // 2. No cookie, no session.
  assert.deepEqual(fresh.cookieSets, [], "new: cookies().set never called");
  assert.deepEqual(existing.cookieSets, [], "existing: cookies().set never called");
  console.log("ok: 2. no Set-Cookie: the cookie store the action writes to was never set (no session)");

  // 3. Every table identical (limiter rows and the audit log excluded, see above).
  assert.deepEqual(await snapshot(), before, "every public table md5-identical (users, agent_configs, trials, products, verifications...)");
  assert.equal(await userCount(NEW_ADDRESS), 0, "no account for the new address");
  assert.deepEqual(await eventsSince(events0), ["signup_sender_missing", "signup_sender_missing"], "events: only the handler's audit line, one per attempt");
  console.log("ok: 3. every public table md5-identical before / after (excluded: app_settings rate_limit:* rows, and events, whose only new rows are 2 signup_sender_missing audit lines)");

  // 4. No e-mail, no owner notice.
  assert.deepEqual(sent, [], "no verification e-mail");
  assert.deepEqual(notices, [], "no owner notice to the existing account");
  assert.ok(alerts.length > 0 && alerts.every((k) => k.startsWith("signup_sender_missing:vox:")), "only the (fake) admin alert about the missing sender");
  console.log("ok: 4. no verification e-mail, no owner notice (only the fake admin alert about the missing sender)");

  // ── 5. EMAIL_FROM_VOX set (mock): the guard opens ──────────────────────
  process.env.EMAIL_FROM_VOX = VOX_FROM;
  try {
    const open = await submit(NEW_ADDRESS, "203.0.113.12");
    assert.equal(open.state, undefined, "no form state: the action redirected");
    assert.equal(open.redirect, checkInboxPath("vox", "fr", NEW_ADDRESS), "the neutral check-inbox page");
    assert.deepEqual(open.cookieSets, [], "still no cookie (the sign-up signs nobody in)");
    assert.equal(await userCount(NEW_ADDRESS), 1, "the unverified account now exists");
    assert.deepEqual(sent, [NEW_ADDRESS], "one (fake) verification e-mail");
    const owner = await submit(EXISTING_ADDRESS, "203.0.113.13");
    assert.equal(owner.redirect, checkInboxPath("vox", "fr", EXISTING_ADDRESS), "existing: the same check-inbox answer");
    assert.deepEqual(notices, [EXISTING_ADDRESS], "existing: the (fake) owner notice, so its absence above is real");
  } finally {
    delete process.env.EMAIL_FROM_VOX;
  }
  console.log(`ok: 5. EMAIL_FROM_VOX set (mock) → the same NEW address lands on ${checkInboxPath("vox", "fr", NEW_ADDRESS)} with one fake e-mail; the existing one gets the owner notice: the guard opens`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

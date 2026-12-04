// Neutral sign-up (VP): sign-up never reveals whether an address has an
// account. The front-end half:
//   1. sign-up for a NEW and an EXISTING address (password or Google), with
//      mock deps: the same redirect, to the check-inbox page, and nobody is
//      signed in (the action has no sign-in to call: no session cookie);
//      reception (lib/auth/email-signup-action.ts) and vox (auth-core.ts);
//   2. the check-inbox page always links « Se connecter » and « Mot de passe
//      oublié ? » on the site's OWN paths: reception fr / en / he, vox fr / en;
//   3. the code page renders WITHOUT a session (nothing to read one), pre-fills
//      the address from ?email=, and its code field's length is
//      lib/verify-code.ts CODE_LENGTH (inputMode numeric, one-time-code);
//   4. every verify failure → ONE outcome (one sentence), success → "ok";
//      the body is { email, code }, never a site;
//   5. resend: every answer → the ONE neutral sentence, a 429 → a calm line;
//   6. no "exists" / "exists_google" sign-up copy: the keys are gone and no
//      sign-up page renders it, whatever ?error= says;
//   7. vox sign-up is still refused (the signup_unavailable guard);
//   8. each rule is shown to fail on a mutant.
// Mock data only (example.test). No network, no database.
// Run with:  npx tsx scripts/tests/neutral-signup.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import VerifyEmailPage from "../../app/[locale]/verify-email/page";
import { AFTER_VERIFY_PATH } from "../../app/[locale]/verify-email/verify-form";
import { SignupContent } from "../../app/[locale]/signup/signup-content";
import { voxSignUp, type VoxSignUpDeps } from "../../app/vox-site/[locale]/auth-core";
import { renderVerifyPage } from "../../app/vox-site/[locale]/auth-render";
import { SIGNUP_UNAVAILABLE } from "../../components/vox/auth-state";
import { voxMessages, VOX_MESSAGES } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { voxHref } from "../../components/vox/routes";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { checkInboxLinks, checkInboxPath, emailFromQuery, signupLandsOnInbox } from "../../lib/auth/check-inbox";
import { emailSignupAction, type EmailSignupActionDeps } from "../../lib/auth/email-signup-action";
import { SIGN_IN_PATH } from "../../lib/auth/sign-in-path";
import { RESEND_CODE_PATH, resendSignupCode, VERIFY_CODE_PATH, verifySignupCode, type CodeFetch } from "../../lib/auth/signup-code-client";
import { RESET_PASSWORD_PATH } from "../../lib/password-reset/policy";
import { SITE_HEADER } from "../../lib/site-from-headers";
import type { SignupOutcome } from "../../lib/verification-limits/signup";
import { CODE_LENGTH } from "../../lib/verify-code";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const RECEPTION_LOCALES = ["fr", "en", "he"] as const;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
const withRouter = (node: ReactNode) => h(AppRouterContext.Provider, { value: ROUTER }, node);
const renderReception = (l: string, node: ReactNode) =>
  renderToStaticMarkup(withRouter(h(Intl, { locale: l, messages: messages(l), timeZone: "UTC" }, node)));
const renderVox = (l: VoxLocale, node: ReactNode) => renderToStaticMarkup(withRouter(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, node)));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

class Redirected extends Error {
  constructor(readonly url: string) {
    super(`redirect ${url}`);
  }
}
async function settle(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "<no redirect>";
  } catch (e) {
    if (e instanceof Redirected) return e.url;
    const digest = String((e as { digest?: string })?.digest ?? "");
    const m = /^NEXT_REDIRECT;[a-z]+;([^;]+);30[37];/.exec(digest);
    if (m) return m[1];
    throw e;
  }
}

// What the BE answers for each kind of address (today's SignupOutcome, and
// the confirmed post-BE shape). All of them must look the same.
const NEW = { ok: true, email: "new@example.test", userId: "u-new" } as unknown as SignupOutcome;
const EXISTING = { ok: false, error: "exists" } as unknown as SignupOutcome;
const GOOGLE = { ok: false, error: "exists_google" } as unknown as SignupOutcome;
const AFTER_BE: SignupOutcome = { ok: true, next: "check_inbox", email: "new@example.test" };
const CASES: [string, SignupOutcome][] = [
  ["new", NEW],
  ["existing", EXISTING],
  ["google", GOOGLE],
  ["after-BE shape", AFTER_BE],
];

type ReceptionAction = (fd: FormData, ctx: { locale: string; ip: string }, deps: EmailSignupActionDeps) => Promise<void>;

/** Rule 1 (reception): every outcome → the same redirect, no other dependency touched. Returns the problems. */
async function receptionNeutral(action: ReceptionAction): Promise<string[]> {
  const problems: string[] = [];
  for (const locale of RECEPTION_LOCALES) {
    const seen = new Map<string, string>();
    for (const [name, outcome] of CASES) {
      const touched: string[] = [];
      // A Proxy: any dependency besides signup / redirect (a sign-in, a
      // cookie write) is recorded and fails the rule.
      const deps = new Proxy(
        {
          signup: async () => outcome,
          redirect: (u: string) => {
            throw new Redirected(u);
          },
        } as EmailSignupActionDeps,
        {
          get(t, k) {
            if (k !== "signup" && k !== "redirect") touched.push(String(k));
            return (t as unknown as Record<string | symbol, unknown>)[k];
          },
        },
      );
      const fd = new FormData();
      fd.set("email", " New@Example.test ");
      fd.set("password", "mock-password");
      fd.set("door", "connect");
      seen.set(name, await settle(action(fd, { locale, ip: "203.0.113.7" }, deps)));
      if (touched.length) problems.push(`${locale} ${name}: touched ${touched.join(",")}`);
    }
    const urls = new Set(seen.values());
    if (urls.size !== 1) problems.push(`${locale}: redirects differ ${JSON.stringify([...seen])}`);
    const want = `/${locale}/verify-email?email=new%40example.test`;
    if (seen.get("new") !== want) problems.push(`${locale}: new → ${seen.get("new")}, want ${want}`);
  }
  return problems;
}

type VoxAction = typeof voxSignUp;
async function voxNeutral(action: VoxAction): Promise<string[]> {
  const problems: string[] = [];
  for (const l of VOX_LOCALES) {
    const seen = new Map<string, string>();
    for (const [name, outcome] of CASES) {
      const touched: string[] = [];
      const deps = new Proxy(
        {
          site: async () => "vox",
          signup: async () => outcome,
          ip: async () => "203.0.113.8",
          redirect: (u: string) => {
            throw new Redirected(u);
          },
        } as VoxSignUpDeps,
        {
          get(t, k) {
            if (!["site", "signup", "ip", "redirect"].includes(String(k))) touched.push(String(k));
            return (t as unknown as Record<string | symbol, unknown>)[k];
          },
        },
      );
      const fd = new FormData();
      fd.set("email", "New@Example.test");
      fd.set("password", "mock-password");
      seen.set(name, await settle(action(l, fd, deps)));
      if (touched.length) problems.push(`${l} ${name}: touched ${touched.join(",")}`);
    }
    if (new Set(seen.values()).size !== 1) problems.push(`${l}: redirects differ ${JSON.stringify([...seen])}`);
    const want = `/${l}/verification?email=new%40example.test`;
    if (seen.get("new") !== want) problems.push(`${l}: new → ${seen.get("new")}, want ${want}`);
  }
  return problems;
}

// ── fake fetch ────────────────────────────────────────────────────────────────
type Call = { url: string; method: string; body: unknown };
function fakeFetch(answer: { status: number; body?: unknown; raw?: string } | "offline") {
  const calls: Call[] = [];
  const fetch: CodeFetch = async (url, init) => {
    calls.push({ url, method: String(init?.method), body: JSON.parse(String(init?.body ?? "null")) });
    if (answer === "offline") throw new TypeError("offline");
    return new Response(answer.raw ?? JSON.stringify(answer.body ?? {}), { status: answer.status, headers: { "Content-Type": "application/json" } });
  };
  return { fetch, calls };
}
const VERIFY_FAILURES: Array<{ status: number; body?: unknown; raw?: string } | "offline"> = [
  { status: 400, body: { ok: false, error: "invalid_code" } },
  { status: 400, body: { ok: false, error: "expired" } },
  { status: 400, body: {} },
  { status: 429, body: { error: "rate_limited" } },
  { status: 500, body: {} },
  { status: 503, body: { ok: false, error: "signup_unavailable" } },
  { status: 200, body: { ok: false } },
  { status: 200, raw: "not json" },
  { status: 404, raw: "<html>" },
  "offline",
];

async function verifyNeutral(verify: typeof verifySignupCode): Promise<string[]> {
  const problems: string[] = [];
  const outcomes = new Set<string>();
  for (const a of VERIFY_FAILURES) {
    const f = fakeFetch(a);
    outcomes.add(await verify("a@example.test", "123456", { fetch: f.fetch }));
    const c = f.calls[0];
    if (!c || c.url !== VERIFY_CODE_PATH || c.method !== "POST") problems.push(`verify call ${JSON.stringify(c)}`);
    else if (JSON.stringify(Object.keys(c.body as object).sort()) !== '["code","email"]') problems.push(`verify body ${JSON.stringify(c.body)}`);
  }
  if (outcomes.size !== 1 || !outcomes.has("invalid_code")) problems.push(`failures → ${JSON.stringify([...outcomes])}`);
  const ok = fakeFetch({ status: 200, body: { ok: true } });
  if ((await verify("a@example.test", "123456", { fetch: ok.fetch })) !== "ok") problems.push("success is not ok");
  return problems;
}

async function resendNeutral(resend: typeof resendSignupCode): Promise<string[]> {
  const problems: string[] = [];
  for (const a of [{ status: 200, body: { ok: true } }, { status: 200, body: { ok: false } }, { status: 400, body: { error: "invalid_email" } }, { status: 500, body: {} }, { status: 503, body: {} }, "offline"] as const) {
    const f = fakeFetch(a);
    const r = await resend("a@example.test", { fetch: f.fetch });
    if (r !== "sent") problems.push(`resend ${JSON.stringify(a)} → ${r}`);
    const c = f.calls[0];
    if (!c || c.url !== RESEND_CODE_PATH || c.method !== "POST" || JSON.stringify(c.body) !== '{"email":"a@example.test"}') problems.push(`resend call ${JSON.stringify(c)}`);
  }
  if ((await resend("a@example.test", { fetch: fakeFetch({ status: 429, body: { error: "rate_limited" } }).fetch })) !== "rate_limited") problems.push("429 is not calm");
  return problems;
}

async function main() {
  // ── 1. New vs existing: the same redirect, nobody signed in ────────────────
  assert.deepEqual(await receptionNeutral(emailSignupAction), [], "reception: neutral");
  assert.deepEqual(await voxNeutral(voxSignUp), [], "vox: neutral");
  for (const o of [NEW, EXISTING, GOOGLE, AFTER_BE]) assert.equal(signupLandsOnInbox(o), true, JSON.stringify(o));
  for (const e of ["invalid", "rate_limited", "site_closed", "signup_unavailable"]) {
    assert.equal(signupLandsOnInbox({ ok: false, error: e }), false, `${e}: looked nothing up, stays on the form`);
  }
  // The pages: the action's wiring has no sign-in left (the page passes only signup + redirect).
  const signupPage = read("app/[locale]/signup/page.tsx");
  assert.doesNotMatch(signupPage, /signIn\("credentials"/, "reception sign-up page: no credentials sign-in");
  assert.doesNotMatch(read("app/vox-site/[locale]/auth-core.ts").slice(read("app/vox-site/[locale]/auth-core.ts").indexOf("export async function voxSignUp")), /deps\.signIn\(/, "vox sign-up: no sign-in");
  console.log("  ✓ 1. new / existing / Google: the same check-inbox redirect, nothing else touched (no sign-in, no cookie)");

  // ── 2 + 3. The check-inbox pages: links, no session, pre-fill, code shape ──
  const codeField = (html: string, digits: number) => {
    const input = /<input[^>]*name="code"[^>]*>/.exec(html)?.[0] ?? "";
    assert.ok(input, "a code field");
    assert.ok(input.includes(`maxLength="${digits}"`) && input.includes(`minLength="${digits}"`), `length ${digits}: ${input}`);
    assert.ok(input.includes(`pattern="[0-9]{${digits}}"`), `pattern: ${input}`);
    assert.ok(/inputMode="numeric"/i.test(input) && /autoComplete="one-time-code"/i.test(input), `numeric one-time-code: ${input}`);
    assert.ok(input.includes('dir="ltr"'), "a code reads left to right (he too)");
  };
  for (const l of RECEPTION_LOCALES) {
    const V = messages(l).VerifyEmail;
    const page = async (email?: unknown) =>
      renderReception(l, (await VerifyEmailPage({ params: Promise.resolve({ locale: l }), searchParams: Promise.resolve({ email: email as string }) })) as ReactElement);
    const html = await page("new@example.test");
    assert.ok(html.includes(`href="${SIGN_IN_PATH.reception(l)}"`) && html.includes(esc(V.haveAccount)) && html.includes(esc(V.signInLink)), `${l}: « Se connecter » → ${SIGN_IN_PATH.reception(l)}`);
    assert.ok(html.includes(`href="${RESET_PASSWORD_PATH.reception}"`) && html.includes(esc(V.forgotLink)), `${l}: « Mot de passe oublié ? » → ${RESET_PASSWORD_PATH.reception}`);
    assert.ok(/<input[^>]*name="email"[^>]*value="new@example.test"/.test(html), `${l}: the address pre-filled (editable)`);
    assert.ok(!/<input[^>]*name="email"[^>]*readOnly/i.test(html), `${l}: the address stays editable`);
    codeField(html, CODE_LENGTH);
    assert.ok(html.includes(esc(V.resendButton)), `${l}: always the "new code" action`);
    assert.equal(html.match(/<h1\b/g)?.length, 1, `${l}: one h1`);
    for (const junk of [undefined, "", ["a@example.test", "b@example.test"], "x".repeat(300) + "@example.test"]) {
      assert.ok(/<input[^>]*name="email"[^>]*value=""/.test(await page(junk)), `${l}: ?email=${JSON.stringify(junk)?.slice(0, 20)} → empty field`);
    }
  }
  assert.deepEqual(checkInboxLinks("leads", "he"), { signIn: "/he/login", forgot: RESET_PASSWORD_PATH.reception }, "leads uses reception's pages");
  assert.equal(checkInboxPath("leads", "en", "a@example.test"), "/en/verify-email?email=a%40example.test");
  // The page reads no session: nothing session-shaped is imported by it.
  for (const f of ["app/[locale]/verify-email/page.tsx", "app/[locale]/verify-email/verify-form.tsx"]) {
    assert.doesNotMatch(read(f), /@\/auth"|from "next-auth|\bauth\(\)|getServerSession|cookies\(\)/, `${f}: no session read`);
  }
  assert.equal(AFTER_VERIFY_PATH, "/onboarding", "reception continues to its post-verify destination");

  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth.verify;
    const html = renderVox(l, (await renderVerifyPage(l, { email: "new@example.test" })) as ReactElement);
    assert.ok(html.includes(`href="${SIGN_IN_PATH.vox(l)}"`) && html.includes(esc(A.signInLink)) && html.includes(esc(A.haveAccount)), `${l}: « Se connecter » → ${SIGN_IN_PATH.vox(l)}`);
    assert.ok(html.includes(`href="${voxHref(l, "forgot")}"`) && html.includes(esc(A.forgot)), `${l}: « Mot de passe oublié ? » → ${voxHref(l, "forgot")}`);
    assert.ok(/<input[^>]*name="email"[^>]*value="new@example.test"/.test(html), `${l}: the address pre-filled`);
    codeField(html, CODE_LENGTH);
    assert.ok(html.includes(esc(A.resend)), `${l}: always the "new code" action`);
    const bare = renderVox(l, (await renderVerifyPage(l, {})) as ReactElement);
    assert.ok(/<input[^>]*name="email"[^>]*value=""/.test(bare), `${l}: no ?email= → an empty field, no redirect`);
  }
  assert.equal(checkInboxPath("vox", "he", "a@example.test"), "/fr/verification?email=a%40example.test", "vox has no he: fr");
  console.log("  ✓ 2+3. check-inbox pages: both links on the site's own paths (fr/en/he, vox fr/en), no session, ?email= pre-filled, CODE_LENGTH field");

  // ── 4. Verify: one outcome for every failure ───────────────────────────────
  assert.deepEqual(await verifyNeutral(verifySignupCode), [], "verify: neutral");
  for (const l of RECEPTION_LOCALES) assert.ok(messages(l).VerifyEmail.errInvalidCode, `${l}: the one sentence`);
  for (const k of ["errVerifyRateLimited", "errFallback", "errBadLength"]) {
    for (const l of RECEPTION_LOCALES) assert.equal(messages(l).VerifyEmail[k], undefined, `${l}: VerifyEmail.${k} is gone (one sentence only)`);
  }
  for (const l of VOX_LOCALES) assert.equal((VOX_MESSAGES[l].Vox.auth.verify as Record<string, unknown>).errors, undefined, `vox ${l}: one sentence, no per-reason errors`);
  console.log("  ✓ 4. verify: every failure (400 / 429 / 5xx / bad body / offline) → invalid_code; 200 ok → ok; body { email, code } only");

  // ── 5. Resend: the neutral sentence, a calm 429 ────────────────────────────
  assert.deepEqual(await resendNeutral(resendSignupCode), [], "resend: neutral");
  const VP_SENTENCE = "Si un compte attend une vérification, un nouveau code a été envoyé. Réessayez plus tard sinon.";
  assert.equal(messages("fr").VerifyEmail.resendNeutral, VP_SENTENCE);
  assert.equal(VOX_MESSAGES.fr.Vox.auth.verify.resent, VP_SENTENCE);
  for (const l of RECEPTION_LOCALES) assert.ok(messages(l).VerifyEmail.resendNeutral && messages(l).VerifyEmail.resendRateLimited, `${l}: resend sentences`);
  console.log("  ✓ 5. resend: every answer → the neutral sentence, 429 → calm; body { email } only");

  // ── 6. No "exists" copy ────────────────────────────────────────────────────
  for (const l of RECEPTION_LOCALES) {
    const S = messages(l).Signup;
    assert.equal(S.errExists, undefined, `${l}: Signup.errExists gone`);
    assert.equal(S.errExistsGoogle, undefined, `${l}: Signup.errExistsGoogle gone`);
    for (const error of ["exists", "exists_google"]) {
      const html = renderReception(l, h(SignupContent, { error, door: "reception", handleSignup: async () => {}, startGoogleSignup: async () => {} }));
      assert.doesNotMatch(html, /role="alert"/, `${l} /signup?error=${error}: nothing rendered`);
    }
  }
  for (const l of VOX_LOCALES) {
    const E = VOX_MESSAGES[l].Vox.auth.signUp.errors as Record<string, unknown>;
    assert.equal(E.exists, undefined, `vox ${l}: signUp.errors.exists gone`);
    assert.equal(E.exists_google, undefined, `vox ${l}: signUp.errors.exists_google gone`);
  }
  // No sign-up / check-inbox sentence talks about an existing account.
  const EXISTS_WORDS = /existe déjà|already exists|already registered|déjà inscrit|כבר קיים|linked to a Google|liée à un compte Google/i;
  for (const l of RECEPTION_LOCALES) {
    for (const ns of ["Signup", "VerifyEmail"]) assert.doesNotMatch(JSON.stringify(messages(l)[ns]), EXISTS_WORDS, `${l} ${ns}`);
  }
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth;
    assert.doesNotMatch(JSON.stringify([A.signUp, A.verify]), EXISTS_WORDS, `vox ${l} sign-up / verify`);
  }
  console.log("  ✓ 6. no exists / exists_google key or sentence; ?error=exists renders nothing");

  // ── 7. Vox sign-up is still refused (stage 2) ──────────────────────────────
  {
    for (const k of ["EMAIL_FROM_VOX", "SITES_LIVE"]) delete process.env[k];
    const se = await import("../../lib/site-email");
    se.siteEmailDeps.alert = async () => true;
    se.siteEmailDeps.log = () => {};
    const { signupWithEmail } = await import("../../lib/verification-limits/signup");
    let provisioned = 0;
    const outcome = await signupWithEmail(
      { email: "new@example.test", password: "mock-password", locale: "fr", ip: "203.0.113.9" },
      {
        consume: async () => ({ ok: true }) as never,
        site: async () => "vox",
        findUser: async () => null,
        hashPassword: async () => "mock-hash",
        provision: async () => (provisioned++, { id: "u" }),
        createCode: async () => ({ ok: false }),
        send: async () => ({ ok: true }),
        ownsSomething: async () => false,
        deleteUser: async () => {},
        sendOwnerNotice: async () => ({ ok: true }),
        alert: async () => {},
        log: async () => {},
        defer: () => false,
      },
    );
    assert.deepEqual(outcome, { ok: false, error: "signup_unavailable" }, "vox without its sender: refused");
    assert.equal(provisioned, 0, "no account");
    const redirects: string[] = [];
    const state = await voxSignUp("fr", (() => {
      const f = new FormData();
      f.set("email", "new@example.test");
      f.set("password", "mock-password");
      return f;
    })(), {
      site: async () => "vox",
      signup: async () => outcome,
      ip: async () => "203.0.113.9",
      redirect: ((u: string) => {
        redirects.push(u);
        throw new Redirected(u);
      }) as never,
    });
    assert.deepEqual(state, { error: SIGNUP_UNAVAILABLE, email: "new@example.test" }, "the form shows the calm closed line");
    assert.deepEqual(redirects, [], "no check-inbox page while sign-ups are closed");
  }
  console.log("  ✓ 7. vox sign-up still refused (signup_unavailable): no account, no redirect");

  // ── 8. Mutants ─────────────────────────────────────────────────────────────
  // (a) the old action: signs the new account in, bounces "exists" to the form.
  const oldReception: ReceptionAction = async (fd, ctx, deps) => {
    const o = await deps.signup({ email: fd.get("email"), password: fd.get("password"), locale: ctx.locale, ip: ctx.ip, door: "reception" });
    if (!o.ok) return deps.redirect(`/${ctx.locale}/signup?error=${o.error}`);
    await (deps as unknown as { signIn: (e: string, p: string) => Promise<void> }).signIn?.(o.email, "x");
    return deps.redirect("/verify-email");
  };
  assert.notDeepEqual(await receptionNeutral(oldReception), [], "mutant: the old reception action is caught");
  // (b) a vox action that names the existing account's case.
  const leakyVox: VoxAction = async (l, fd, deps) => {
    const o = await deps.signup({ email: fd.get("email"), password: fd.get("password"), locale: String(l), ip: "x" });
    if (!o.ok) return { error: "generic", email: "x" };
    return deps.redirect(checkInboxPath("vox", String(l), "new@example.test"));
  };
  assert.notDeepEqual(await voxNeutral(leakyVox), [], "mutant: a vox action that stays on the form for 'exists' is caught");
  // (c) a verify client with a per-reason answer (an oracle).
  const leakyVerify: typeof verifySignupCode = async (e, c, d) => {
    const res = await d.fetch(VERIFY_CODE_PATH, { method: "POST", body: JSON.stringify({ email: e, code: c }) }).catch(() => null);
    if (!res) return "invalid_code";
    return res.status === 200 ? "ok" : res.status === 429 ? ("rate_limited" as "invalid_code") : "invalid_code";
  };
  assert.notDeepEqual(await verifyNeutral(leakyVerify), [], "mutant: a 429-specific verify answer is caught");
  // (d) a verify client that sends the site.
  const siteVerify: typeof verifySignupCode = (e, c, d) =>
    verifySignupCode(e, c, { fetch: (u, i) => d.fetch(u, { ...i, body: JSON.stringify({ email: e, code: c, site: "vox" }) }) });
  assert.notDeepEqual(await verifyNeutral(siteVerify), [], "mutant: a site in the body is caught");
  // (e) a resend client that reports a failure.
  const leakyResend: typeof resendSignupCode = async (e, d) => {
    const res = await d.fetch(RESEND_CODE_PATH, { method: "POST", body: JSON.stringify({ email: e }) }).catch(() => null);
    return res?.status === 429 ? "rate_limited" : res?.ok ? "sent" : ("unavailable" as "sent");
  };
  assert.notDeepEqual(await resendNeutral(leakyResend), [], "mutant: a 'not sent' resend answer is caught");
  // (f) a hard-coded code length / links on the wrong site.
  {
    const wrong = (CODE_LENGTH as number) === 4 ? 6 : 4;
    const field = `<input name="code" maxLength="${wrong}" minLength="${wrong}" pattern="[0-9]{${wrong}}" inputMode="numeric" autoComplete="one-time-code" dir="ltr">`;
    assert.throws(() => codeField(field, CODE_LENGTH), "mutant: a code length that is not CODE_LENGTH is caught");
  }
  assert.notEqual(checkInboxLinks("vox", "fr").signIn, SIGN_IN_PATH.reception("fr"), "mutant guard: vox never links reception's sign-in");
  assert.equal(emailFromQuery(["a@example.test"]), "", "an array is never a pre-fill");
  console.log("  ✓ 8. mutants: old action, leaky vox action, per-reason verify, site in body, leaky resend, hard-coded length — each caught");

  console.log("neutral-signup: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

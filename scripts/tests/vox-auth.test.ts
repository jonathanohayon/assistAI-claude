// V4: the vox account pages (sign-in, sign-up, forgotten password, reset,
// e-mail code) and the signed-in header.
//   1. routes: every page exists where VOX_PATHS says; the reset page's folder
//      IS lib/password-reset/policy.ts RESET_PASSWORD_PATH.vox(locale) and its
//      page imports the constant;
//   2. the reset token (VP rules): read from the fragment, the URL replaced
//      by its bare path BEFORE any request; POSTed in the BODY only; ONE
//      sentence for every invalid token; too_short / 429 their own;
//   3. the reset request: every 200 reads "Si un compte existe…", never
//      "unknown address";
//   4. Google: a client call (csrf + POST signin/google) with the vox
//      callbackUrl, same-origin URLs only; an Auth.js error page is never
//      followed;
//   5. the server actions: vox site only, one sentence for any refused
//      credentials, redirects to vox paths, sign-up → code check;
//   6. the pages render in fr and en (one h1, noindex, 404 off vox / in he),
//      signed in → "Mes agents"; the code page's three states;
//   7. the header: signed out "Connexion / Créer un compte", signed in
//      "Mes agents / Se déconnecter"; the layout's session read fails open;
//   8. no third-party script, no inline script, no WhatsApp in the auth files;
//   9. each rule is shown to fail on a mutant.
// Mock data only (example.test addresses, a made-up token). Run with:
//   npx tsx scripts/tests/vox-auth.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxLocaleOf, voxSignIn, voxSignOut, voxSignUp, type VoxAuthDeps, type VoxSignUpDeps } from "../../app/vox-site/[locale]/auth-core";
import {
  renderForgotPage,
  renderResetPage,
  renderSignInPage,
  renderSignUpPage,
  renderVerifyPage,
  voxAuthMetadata,
  type VoxAuthPageDeps,
} from "../../app/vox-site/[locale]/auth-render";
import { voxSessionUserId, voxSignedIn } from "../../app/vox-site/[locale]/session-source";
import {
  confirmReset,
  forgotOutcome,
  requestReset,
  resetOutcome,
  startGoogleSignIn,
  takeResetToken,
  VOX_AUTH_BASE_PATH,
  type ResetWindow,
} from "../../components/vox/auth-client";
import { safeVoxCallback, signInHasAuthError, signInNotice } from "../../components/vox/auth-state";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VOX_PATHS, voxHref } from "../../components/vox/routes";
import { VoxHeader } from "../../components/vox/Shell";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { MIN_PASSWORD_LENGTH } from "../../lib/auth/password-rules";
import { SIGN_IN_PATH } from "../../lib/auth/sign-in-path";
import { RESET_PASSWORD_PATH, RESET_PAGE_VOX_LOCALES, RESET_TOKEN_TTL_MINUTES } from "../../lib/password-reset/policy";
import { CODE_LENGTH } from "../../lib/verify-code";
import { SITE_HEADER } from "../../lib/site-from-headers";
import type { SignupOutcome } from "../../lib/verification-limits/signup";
import { setRequestHeaders } from "./lib/site-render-harness";
import { voxSources } from "./lib/vox-import-guard";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const VOX_APP = path.join(ROOT, "app", "vox-site", "[locale]");
const src = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node)));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function thrown(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (e) {
    return String((e as { digest?: string })?.digest ?? e);
  }
}
const redirectTarget = (digest: string) => /^NEXT_REDIRECT;[a-z]+;([^;]+);30[37];/.exec(digest)?.[1] ?? null;

const TOKEN = "A".repeat(20) + "b".repeat(20) + "-_9"; // 43 base64url characters, made up

// ── fakes ────────────────────────────────────────────────────────────────────
type Call = { url: string; method: string; headers: Record<string, string>; body: string; hashAtCall: string };
/** A browser: location + history, and a fetch that records what location held at each call. */
function fakeBrowser(href: string, answer: (c: Call) => { status: number; body: unknown }) {
  const url = new URL(href);
  const calls: Call[] = [];
  const replaced: { data: unknown; url: string | null | undefined; hashBefore: string }[] = [];
  const win: ResetWindow & { href(): string } = {
    location: {
      get hash() {
        return url.hash;
      },
      get pathname() {
        return url.pathname;
      },
    },
    history: {
      replaceState(data, _u, next) {
        replaced.push({ data, url: next, hashBefore: url.hash });
        if (typeof next === "string") {
          const n = new URL(next, url);
          url.pathname = n.pathname;
          url.search = n.search;
          url.hash = n.hash;
        }
      },
    },
    href: () => url.href,
  };
  const fetchImpl = async (u: string, init?: RequestInit) => {
    const hs: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (hs[k] = v));
    const c: Call = { url: u, method: init?.method ?? "GET", headers: hs, body: String(init?.body ?? ""), hashAtCall: url.hash };
    calls.push(c);
    const a = answer(c);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "Content-Type": "application/json" } });
  };
  return { win, calls, replaced, fetchImpl };
}

/** The reset page's flow, as ResetPasswordForm runs it: take the token on mount, then submit. */
async function resetFlow(win: ResetWindow, fetchImpl: (u: string, i?: RequestInit) => Promise<Response>, password: string, take = takeResetToken) {
  const token = take(win);
  if (!token) return "no-token" as const;
  return confirmReset(token, password, { fetch: fetchImpl });
}

function authDeps(o: { site?: string; signIn?: (e: string, p: string) => Promise<unknown> } = {}) {
  const calls = { signIn: [] as string[][], redirect: [] as string[] };
  const deps: VoxAuthDeps = {
    site: async () => (o.site ?? "vox") as "vox",
    signIn: async (e, p) => {
      calls.signIn.push([e, p]);
      return o.signIn ? o.signIn(e, p) : "https://vox.example.test/fr";
    },
    authErrorType: (e) => ((e as { type?: string })?.type ? (e as { type: string }).type : null),
    redirect: (p: string) => {
      calls.redirect.push(p);
      throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${p};307;` });
    },
  };
  return { deps, calls };
}
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const authError = (type: string) => Object.assign(new Error(type), { type });

function pageDeps(o: { userId?: string | null; google?: boolean } = {}): VoxAuthPageDeps {
  return {
    userId: async () => (o.userId === undefined ? null : o.userId),
    signInAction: () => async (s) => s,
    signUpAction: () => async (s) => s,
    resetLinkMinutes: RESET_TOKEN_TTL_MINUTES,
    googleOnThisSite: o.google ?? true,
  };
}

async function main() {
  // ── 1. Routes ─────────────────────────────────────────────────────────────
  for (const key of ["login", "signup", "forgot", "verify"] as const) {
    assert.ok(existsSync(path.join(VOX_APP, VOX_PATHS[key].slice(1), "page.tsx")), `${key}: ${VOX_PATHS[key]} has a page`);
  }
  for (const l of RESET_PAGE_VOX_LOCALES) {
    const p = RESET_PASSWORD_PATH.vox(l);
    assert.ok(p.startsWith(`/${l}/`), `${l}: the reset path is locale-prefixed`);
    assert.ok(existsSync(path.join(VOX_APP, p.slice(`/${l}/`.length), "page.tsx")), `${l}: the reset page lives at RESET_PASSWORD_PATH.vox (${p})`);
  }
  const resetPageSrc = readFileSync(path.join(VOX_APP, RESET_PASSWORD_PATH.vox("fr").split("/")[2], "page.tsx"), "utf8");
  assert.match(resetPageSrc, /import \{ RESET_PASSWORD_PATH \} from "@\/lib\/password-reset\/policy"/, "the reset page imports the constant");
  assert.match(resetPageSrc, /renderResetPage\(.*, RESET_PASSWORD_PATH\.vox\)/, "and hands it to the page");
  console.log("  ✓ routes: every account page exists; the reset page is RESET_PASSWORD_PATH.vox and imports it");

  // ── 2. The reset token ────────────────────────────────────────────────────
  {
    const b = fakeBrowser(`https://vox.example.test${RESET_PASSWORD_PATH.vox("fr")}#token=${TOKEN}`, () => ({ status: 200, body: { ok: true, signInRequired: true } }));
    const r = await resetFlow(b.win, b.fetchImpl, "mock-password-1");
    assert.equal(r, "ok");
    assert.equal(b.replaced.length, 1, "one replaceState");
    assert.deepEqual([b.replaced[0].data, b.replaced[0].url], [null, RESET_PASSWORD_PATH.vox("fr")], "replaceState(null, '', location.pathname)");
    assert.equal(b.calls.length, 1, "one request");
    const c = b.calls[0];
    assert.equal(c.hashAtCall, "", "the fragment is gone from location before the first request");
    assert.ok(!b.win.href().includes(TOKEN), "the URL no longer holds the token");
    assert.equal(c.url, "/api/auth/password-reset/confirm", "the confirm route, same origin");
    assert.ok(!c.url.includes(TOKEN), "the token is never in a request URL");
    assert.equal(c.method, "POST");
    assert.deepEqual(JSON.parse(c.body), { token: TOKEN, newPassword: "mock-password-1" }, "the token travels in the BODY");
  }
  // No fragment: nothing replaced, no request; a fragment without a token: cleaned, no request.
  {
    const none = fakeBrowser(`https://vox.example.test${RESET_PASSWORD_PATH.vox("en")}`, () => ({ status: 500, body: {} }));
    assert.equal(await resetFlow(none.win, none.fetchImpl, "x"), "no-token");
    assert.equal(none.replaced.length + none.calls.length, 0);
    const other = fakeBrowser(`https://vox.example.test${RESET_PASSWORD_PATH.vox("en")}#foo=1`, () => ({ status: 500, body: {} }));
    assert.equal(await resetFlow(other.win, other.fetchImpl, "x"), "no-token");
    assert.equal(other.calls.length, 0);
    assert.equal(other.win.href().includes("#"), false, "any fragment is scrubbed");
  }
  // The confirm answers: ONE sentence for every invalid token.
  const RESET_TABLE: [number, unknown, string][] = [
    [200, { ok: true, signInRequired: true }, "ok"],
    [400, { ok: false, error: "invalid_token" }, "invalid_token"],
    [400, { ok: false, error: "too_short" }, "too_short"],
    [429, { ok: false, error: "rate_limited" }, "rate_limited"],
    [400, { ok: false, error: "something_else" }, "generic"],
    [500, {}, "generic"],
    [200, { ok: false }, "generic"],
  ];
  for (const [status, body, want] of RESET_TABLE) {
    assert.equal(resetOutcome(status, body as Record<string, unknown>), want, `confirm ${status} ${JSON.stringify(body)} → ${want}`);
  }
  for (const l of VOX_LOCALES) {
    const R = VOX_MESSAGES[l].Vox.auth.reset.errors;
    // 25/12: a page without its link's content says to open the link again; only a refused link asks for a new one.
    assert.equal(R.no_link, { fr: "Rouvrez le lien reçu par e-mail, ou demandez-en un nouveau.", en: "Open the link in your e-mail again, or ask for a new one." }[l]);
    assert.equal(VOX_MESSAGES[l].Vox.auth.signIn.errors.rate_limited, { fr: "Trop d'essais. Réessayez dans quelques minutes.", en: "Too many tries. Try again in a few minutes." }[l]);
    assert.equal(new Set([R.invalid_token, R.too_short, R.rate_limited, R.generic]).size, 4, `${l}: each reset answer has its own sentence`);
  }
  // A network failure is the generic sentence, never a throw.
  assert.equal(await confirmReset(TOKEN, "x", { fetch: async () => Promise.reject(new Error("offline")) }), "generic");
  // The reset could not be done (a 500 that isn't JSON): "try again in a moment",
  // never the invalid link, and the link stays usable on the page.
  assert.equal(await confirmReset(TOKEN, "x", { fetch: async () => new Response("<html></html>", { status: 500 }) }), "generic");
  const RETRY = { fr: /Réessayez dans un instant/, en: /try again in a moment/i };
  for (const l of VOX_LOCALES) assert.match(VOX_MESSAGES[l].Vox.auth.reset.errors.generic, RETRY[l as keyof typeof RETRY], `${l}: try again in a moment`);
  assert.match(src("components/vox/ResetPasswordForm.tsx"), /setError\(outcome\);[\s\S]*auth\.reset\.errors\.\$\{error\}/);
  // The form's code: replaceState before fetch, token kept in memory only.
  const formSrc = src("components/vox/ResetPasswordForm.tsx");
  assert.doesNotMatch(formSrc, /localStorage|sessionStorage|document\.cookie|console\./, "the token is never stored or logged");
  assert.match(formSrc, /window\.location\.replace\(`\$\{SIGN_IN_PATH\.vox\(locale\)\}\?notice=reset`\)/, "200 → a full load of the vox sign-in page with the neutral notice (the layout re-renders signed out)");
  assert.doesNotMatch(formSrc, /useRouter|router\.(?:push|replace)/, "no client navigation after a reset (a stale header would still say Mes agents)");
  assert.doesNotMatch(formSrc, /signIn\(/, "no automatic sign-in after a reset");
  const takeSrc = src("components/vox/auth-client.ts").slice(src("components/vox/auth-client.ts").indexOf("export function takeResetToken"));
  assert.ok(takeSrc.indexOf("replaceState") < takeSrc.indexOf("return token"), "the URL is cleaned before the token is handed out");
  console.log("  ✓ reset: token from the fragment, URL cleaned before the first request, token in the body only, one invalid-link sentence");

  // ── 3. The reset request: always the same sentence on 200 ─────────────────
  for (const body of [{ ok: true }, {}, { ok: false }]) assert.equal(forgotOutcome(200, body), "sent", "every 200 reads sent");
  assert.equal(forgotOutcome(400, { error: "invalid_email" }), "invalid_email");
  assert.equal(forgotOutcome(429, { error: "rate_limited" }), "rate_limited");
  assert.equal(forgotOutcome(500, {}), "generic");
  {
    const b = fakeBrowser("https://vox.example.test/fr/mot-de-passe-oublie", () => ({ status: 200, body: { ok: true } }));
    assert.equal(await requestReset("someone@example.test", { fetch: b.fetchImpl }), "sent");
    assert.equal(b.calls[0].url, "/api/auth/password-reset/request");
    assert.deepEqual(JSON.parse(b.calls[0].body), { email: "someone@example.test" });
  }
  assert.equal(VOX_MESSAGES.fr.Vox.auth.forgot.sent, "Si un compte existe pour cette adresse, un lien vous a été envoyé.", "fr: the VP's sentence");
  assert.equal(VOX_MESSAGES.en.Vox.auth.forgot.sent, "If an account exists for this address, a link has been sent to it.", "en: the same sentence");
  for (const l of VOX_LOCALES) {
    assert.doesNotMatch(JSON.stringify(VOX_MESSAGES[l].Vox.auth), /inconnu|n'existe pas|unknown (?:address|e-?mail)|no account (?:for|with)|does not exist/i, `${l}: no "unknown address" sentence`);
  }
  console.log("  ✓ forgot: every 200 is 'Si un compte existe…' (fr) / 'If an account exists…' (en)");

  // ── 4. Google: a client sign-in with the vox callbackUrl ──────────────────
  {
    const google = "https://accounts.google.com/o/oauth2/v2/auth?client_id=mock";
    const b = fakeBrowser("https://vox.example.test/fr/connexion", (c) =>
      c.url.endsWith("/csrf") ? { status: 200, body: { csrfToken: "mock-csrf" } } : { status: 200, body: { url: google } },
    );
    const r = await startGoogleSignIn(voxHref("fr", "agents"), { fetch: b.fetchImpl });
    assert.deepEqual(r, { ok: true, url: google });
    assert.deepEqual(b.calls.map((c) => [c.method, c.url]), [["GET", `${VOX_AUTH_BASE_PATH}/csrf`], ["POST", `${VOX_AUTH_BASE_PATH}/signin/google`]]);
    const form = new URLSearchParams(b.calls[1].body);
    assert.equal(form.get("callbackUrl"), "/fr/compte/agents", "callbackUrl = the vox 'Mes agents' path");
    assert.equal(form.get("csrfToken"), "mock-csrf");
    assert.equal(b.calls[1].headers["x-auth-return-redirect"], "1", "Auth.js answers { url } instead of a redirect");
    for (const c of b.calls) assert.ok(c.url.startsWith("/"), "same-origin requests only");
    // An Auth.js error page (pages.error) or no csrf: never followed.
    for (const errUrl of ["https://vox.example.test/login?error=Configuration", `https://vox.example.test${VOX_AUTH_BASE_PATH}/error?error=x`]) {
      const e = fakeBrowser("https://vox.example.test/en/connexion", (c) => (c.url.endsWith("/csrf") ? { status: 200, body: { csrfToken: "t" } } : { status: 200, body: { url: errUrl } }));
      assert.deepEqual(await startGoogleSignIn("/en/compte/agents", { fetch: e.fetchImpl }), { ok: false }, `error page ${errUrl}`);
    }
    const noCsrf = fakeBrowser("https://vox.example.test/en/connexion", () => ({ status: 500, body: {} }));
    assert.deepEqual(await startGoogleSignIn("/en/compte/agents", { fetch: noCsrf.fetchImpl }), { ok: false });
    assert.equal(noCsrf.calls.length, 1, "no sign-in POST without a csrf token");
  }
  // The base path is auth.ts's.
  // #521: auth.ts's basePath is lib/auth/site-auth.ts AUTH_BASE_PATH (the client copy must equal it).
  assert.match(src("auth.ts"), /basePath: AUTH_BASE_PATH\b/, "auth.ts uses AUTH_BASE_PATH");
  assert.equal(VOX_AUTH_BASE_PATH, (await import("../../lib/auth/site-auth")).AUTH_BASE_PATH, "VOX_AUTH_BASE_PATH = site-auth's AUTH_BASE_PATH (auth.ts basePath)");
  // A client call, not a server-action form (the vox CSP's form-action 'self').
  const googleSrc = src("components/vox/GoogleButton.tsx").replace(/^\s*\/\/.*$/gm, "");
  assert.match(googleSrc, /^"use client";/, "GoogleButton is a client component");
  assert.match(googleSrc, /startGoogleSignIn\(callbackUrl/);
  assert.doesNotMatch(googleSrc, /<form/, "no <form> for Google");
  console.log("  ✓ google: csrf + POST signin/google with callbackUrl=/<locale>/compte/agents, same origin, error pages not followed");

  // ── 5. The server actions ─────────────────────────────────────────────────
  assert.equal(voxLocaleOf("en"), "en");
  for (const bad of ["he", "", undefined, "EN", "../x"]) assert.equal(voxLocaleOf(bad), "fr", `locale ${String(bad)} → fr`);
  {
    // Success → /<locale>/compte/agents, the address lower-cased.
    const ok = authDeps();
    assert.equal(redirectTarget(await thrown(() => voxSignIn("en", fd({ email: " Someone@Example.test ", password: "pw" }), ok.deps))), "/en/compte/agents");
    assert.deepEqual(ok.calls.signIn, [["someone@example.test", "pw"]]);
    // Every refusal of the credentials is ONE sentence.
    for (const e of [authError("CredentialsSignin")]) {
      const d = authDeps({ signIn: async () => Promise.reject(e) });
      assert.deepEqual(await voxSignIn("fr", fd({ email: "a@example.test", password: "x" }), d.deps), { error: "credentials", email: "a@example.test" });
    }
    const errUrl = authDeps({ signIn: async () => "https://vox.example.test/login?error=CredentialsSignin" });
    assert.equal((await voxSignIn("fr", fd({ email: "a@example.test", password: "x" }), errUrl.deps)).error, "credentials", "an error URL is a refusal");
    const other = authDeps({ signIn: async () => Promise.reject(authError("CallbackRouteError")) });
    assert.equal((await voxSignIn("fr", fd({ email: "a@example.test", password: "x" }), other.deps)).error, "generic");
    const crash = authDeps({ signIn: async () => Promise.reject(new Error("db down")) });
    assert.match(await thrown(() => voxSignIn("fr", fd({ email: "a@example.test", password: "x" }), crash.deps)), /db down/, "a non-auth error is rethrown");
    const missing = authDeps();
    assert.equal((await voxSignIn("fr", fd({ email: "", password: "x" }), missing.deps)).error, "missing");
    assert.equal(missing.calls.signIn.length, 0);
    // Off the vox site: refused before any sign-in.
    const recep = authDeps({ site: "reception" });
    assert.equal((await voxSignIn("fr", fd({ email: "a@example.test", password: "x" }), recep.deps)).error, "generic");
    assert.equal(recep.calls.signIn.length, 0, "no sign-in off the vox site");
  }
  {
    const signupDeps = (outcome: SignupOutcome, o: Parameters<typeof authDeps>[0] = {}) => {
      const a = authDeps(o);
      const seen: unknown[] = [];
      const deps: VoxSignUpDeps = { ...a.deps, signup: async (i) => (seen.push(i), outcome), ip: async () => "192.0.2.1" };
      return { deps, calls: a.calls, seen };
    };
    // Neutral sign-up (VP): a created account and an existing one (password
    // or Google) take the SAME redirect (the typed address, lower-cased), and
    // nobody is signed in.
    for (const outcome of [
      { ok: true, next: "check_inbox", email: "new@example.test" },
      { ok: true, email: "new@example.test", userId: "u1" },
      { ok: false, error: "exists" },
      { ok: false, error: "exists_google" },
    ] as unknown as SignupOutcome[]) {
      const d = signupDeps(outcome);
      assert.equal(
        redirectTarget(await thrown(() => voxSignUp("en", fd({ email: "New@example.test", password: "mock-password" }), d.deps))),
        "/en/verification?email=new%40example.test",
        `sign-up ${JSON.stringify(outcome)} → the check-inbox page`,
      );
      assert.equal(d.calls.signIn.length, 0, "nobody is signed in");
      // The e-mail only: the password is chosen after the code (a stray field is not forwarded).
      assert.deepEqual(d.seen, [{ email: "New@example.test", locale: "en", ip: "192.0.2.1" }], "no door, no password on vox");
    }
    for (const e of ["invalid", "rate_limited"] as const) {
      const d = signupDeps({ ok: false, error: e });
      assert.deepEqual(await voxSignUp("fr", fd({ email: "x@example.test", password: "p" }), d.deps), { error: e, email: "x@example.test" });
      assert.equal(d.calls.signIn.length, 0);
    }
    for (const outcome of [{ ok: false, error: "site_closed" }, { ok: false, error: "door_moved", redirect: "https://x.example.test" }] as SignupOutcome[]) {
      assert.equal((await voxSignUp("fr", fd({ email: "x@example.test", password: "p" }), signupDeps(outcome).deps)).error, "generic");
    }
    const recep = signupDeps({ ok: true, next: "check_inbox", email: "n@example.test" }, { site: "reception" });
    assert.equal((await voxSignUp("fr", fd({ email: "n@example.test", password: "p" }), recep.deps)).error, "generic");
    assert.equal(recep.seen.length, 0, "no account created off the vox site");
  }
  {
    let out = 0;
    const r: string[] = [];
    const d = await thrown(() => voxSignOut("en", { signOut: async () => void out++, redirect: (p) => (r.push(p), Promise.reject(p)) as never }));
    assert.equal(out, 1);
    assert.deepEqual(r, ["/en"], "sign-out → the vox home");
    void d;
  }
  assert.deepEqual([signInNotice("reset"), signInNotice("created"), signInNotice("exists"), signInNotice("x"), signInNotice(["reset"])], ["reset", "created", "exists", null, null]);
  console.log("  ✓ actions: vox only, one credentials sentence, vox redirects, sign-up → check inbox (new = existing, no sign-in), sign-out → home");

  // ── 6. The pages ──────────────────────────────────────────────────────────
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const PAGES = {
    signIn: (l: string, d = pageDeps()) => renderSignInPage(l, {}, d),
    signUp: (l: string, d = pageDeps()) => renderSignUpPage(l, d),
    forgot: (l: string) => renderForgotPage(l, { resetLinkMinutes: RESET_TOKEN_TTL_MINUTES }),
    reset: (l: string) => renderResetPage(l, RESET_PASSWORD_PATH.vox),
    verify: (l: string) => renderVerifyPage(l, { email: "new@example.test" }),
  } as const;
  const titles = new Set<string>();
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth;
    for (const [name, render] of Object.entries(PAGES)) {
      const html = wrap(l, (await render(l)) as ReactElement);
      assert.equal(html.match(/<h1\b/g)?.length, 1, `${l} ${name}: one h1`);
      // React's own form-replay snippet appears here only because the test's
      // mock action is a plain function (a real server action renders a
      // posting form, no snippet); any OTHER script fails.
      const REACT_FORM_REPLAY = /<script>addEventListener\("submit",function\(a\)\{if\(!a\.defaultPrevented\)[\s\S]*?<\/script>/g;
      assert.doesNotMatch(html.replace(REACT_FORM_REPLAY, ""), /<script\b/i, `${l} ${name}: no script of its own`);
      assert.doesNotMatch(html, /wa\.me|whatsapp/i, `${l} ${name}: no WhatsApp`);
      assert.doesNotMatch(html, /https?:\/\//, `${l} ${name}: no absolute URL (nothing third-party)`);
      const meta = await voxAuthMetadata(l, name as keyof typeof PAGES);
      assert.deepEqual(meta.robots, { index: false, follow: false }, `${l} ${name}: noindex`);
      titles.add(String(meta.title));
    }
    const signIn = wrap(l, (await PAGES.signIn(l)) as ReactElement);
    assert.ok(signIn.includes(esc(A.google)), `${l}: sign-in offers Google`);
    assert.ok(signIn.includes(`href="${voxHref(l, "forgot")}"`), `${l}: sign-in links the forgot page`);
    assert.ok(signIn.includes(`href="${voxHref(l, "signup")}"`), `${l}: sign-in links sign-up`);
    const signUp = wrap(l, (await PAGES.signUp(l)) as ReactElement);
    assert.ok(signUp.includes(esc(A.google)), `${l}: sign-up offers Google`);
    assert.ok(!signUp.includes('type="password"') && !signUp.includes('name="password"'), `${l}: sign-up asks no password (chosen after the code)`);
    const reset = wrap(l, (await PAGES.reset(l)) as ReactElement);
    assert.ok(reset.includes(`minLength="${MIN_PASSWORD_LENGTH}"`), `${l}: reset uses the server's minimum`);
    assert.ok(reset.includes('autoComplete="new-password"') || reset.includes('autocomplete="new-password"'), `${l}: new-password`);
    const forgot = wrap(l, (await PAGES.forgot(l)) as ReactElement);
    assert.ok(forgot.includes('type="email"'), `${l}: forgot asks the address`);
    // Signed in → "Mes agents" (sign-in and sign-up).
    for (const name of ["signIn", "signUp"] as const) {
      assert.equal(redirectTarget(await thrown(() => PAGES[name](l, pageDeps({ userId: "u1" })))), voxHref(l, "agents"), `${l} ${name}: signed in → agents`);
    }
    // The check-inbox page (neutral sign-up): no session read, the address
    // from ?email=, the code's length from lib/verify-code.ts CODE_LENGTH.
    const verify = wrap(l, (await PAGES.verify(l)) as ReactElement);
    assert.ok(verify.includes('value="new@example.test"'), `${l}: the code page pre-fills the address`);
    assert.ok(verify.includes(`[0-9]\\s*){${CODE_LENGTH}}"`) && !/maxLength/i.test(/<input[^>]*name="code"[^>]*>/.exec(verify)?.[0] ?? "maxLength"), `${l}: the code's length from the server, in the pattern only (a pasted space must not cut it)`);
    // The sign-in notices.
    // « Se reconnecter » with another account: a refused Google sign-in comes back with ?error= only; the form stays.
    const other = pageDeps({ userId: "user-mock" });
    for (const search of [{ switch: "1" }, { error: "AccessDenied" }]) assert.match(wrap(l, (await renderSignInPage(l, search, other)) as ReactElement), /name="password"/, `${l} ${JSON.stringify(search)}: a signed-in person still gets the form`);
    await assert.rejects(async () => renderSignInPage(l, {}, other), /NEXT_REDIRECT/, `${l}: plain sign-in page, signed in → their agents`);
    const noticed = wrap(l, (await renderSignInPage(l, { notice: "reset" }, pageDeps())) as ReactElement);
    assert.ok(noticed.includes(esc(A.signIn.notices.reset)), `${l}: the reset notice`);
    assert.ok(noticed.includes('role="status"'));
    const junk = wrap(l, (await renderSignInPage(l, { notice: "<b>x</b>" }, pageDeps())) as ReactElement);
    assert.doesNotMatch(junk, /role="status"/, `${l}: an unknown notice shows nothing`);
  }
  assert.equal(titles.size, Object.keys(PAGES).length * VOX_LOCALES.length, "every page has its own title per locale");
  // 404 off the vox site and in a locale vox does not have.
  for (const header of [{} as Record<string, string>, { [SITE_HEADER]: "reception" }]) {
    setRequestHeaders(header);
    for (const [name, render] of Object.entries(PAGES)) {
      assert.match(await thrown(() => render("fr")), /NEXT_HTTP_ERROR_FALLBACK;404/, `${name}: 404 off vox`);
      assert.match(await thrown(() => voxAuthMetadata("fr", name as keyof typeof PAGES)), /NEXT_HTTP_ERROR_FALLBACK;404/, `${name}: metadata 404 off vox`);
    }
  }
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const [name, render] of Object.entries(PAGES)) assert.match(await thrown(() => render("he")), /NEXT_HTTP_ERROR_FALLBACK;404/, `${name}: 404 in he`);
  // The two locales hold the same keys.
  const keys = (o: unknown, p = ""): string[] =>
    typeof o === "object" && o !== null ? Object.entries(o).flatMap(([k, v]) => keys(v, p ? `${p}.${k}` : k)) : [p];
  assert.deepEqual(keys(VOX_MESSAGES.en.Vox.auth), keys(VOX_MESSAGES.fr.Vox.auth), "fr and en: the same auth keys");
  console.log("  ✓ pages: fr + en, one h1, noindex, own titles, 404 off vox / in he, signed in → agents, code page states");

  // ── 6b. /connexion's query (the proxy sends Auth.js's /login here) ───────────
  {
    const AGENTS = "/fr/compte/agents";
    // callbackUrl: a relative vox path only.
    for (const good of ["/fr/compte/agents", "/en/compte/agents/abc?x=1", "/fr", "/en?tab=1", "/fr/aide#limits"]) {
      assert.equal(safeVoxCallback(good, AGENTS), good, `kept: ${good}`);
    }
    const EVIL = [
      "//evil.example", "https://evil.example", "http://evil.example/fr", "/\\evil.example", "\\\\evil.example", "/fr//evil.example",
      "%2F%2Fevil.example", "/%2F%2Fevil.example", "/fr/%2F%2Fevil.example", "/%5Cevil.example", "/fr/%5C%5Cevil.example", "%2Ffr",
      "javascript:alert(1)", "/fr\tx", "/fr\nx", "%0A/fr", "/fr%0Ax", "data:text/html,x", "evil.example/fr", "fr/compte", "/he/compte", "/frx", "",
      "/fr/%E0%A4%A", "/" + "a".repeat(600),
    ];
    for (const bad of EVIL) assert.equal(safeVoxCallback(bad, AGENTS), AGENTS, `refused: ${JSON.stringify(bad)}`);
    for (const bad of [undefined, null, 42, ["/fr"], { a: 1 }]) assert.equal(safeVoxCallback(bad, AGENTS), AGENTS);
    // ?error: ANY value (empty, unknown, markup) → present; absent → none.
    for (const v of ["Configuration", "AccessDenied", "", "x<script>", ["a", "b"]]) assert.equal(signInHasAuthError(v), true);
    assert.equal(signInHasAuthError(undefined), false);
    for (const l of VOX_LOCALES) {
      const S = VOX_MESSAGES[l].Vox.auth.signIn;
      const render = async (search: Record<string, string | string[]>) => wrap(l, (await renderSignInPage(l, search, pageDeps())) as ReactElement);
      for (const code of ["Configuration", "AccessDenied", "OAuthAccountNotLinked", "CredentialsSignin", "", "zz-unknown", "<img src=x onerror=1>"]) {
        const html = await render({ error: code });
        assert.ok(html.includes(esc(S.authError)), `${l}: ?error=${code} → the one sentence`);
        assert.equal(html.match(/role="alert"/g)?.length, 1, `${l}: one alert`);
        if (code) assert.ok(!html.includes(esc(code)) && !html.includes(code), `${l}: the code ${code} is never rendered`);
      }
      assert.doesNotMatch(await render({}), /role="alert"/, `${l}: no error without ?error`);
      // ?notice=exists: its sentence (info).
      const exists = await render({ notice: "exists" });
      assert.ok(exists.includes(esc(S.notices.exists)) && exists.includes('role="status"'), `${l}: ?notice=exists`);
      // callbackUrl reaches the form and Google only when safe.
      const kept = await render({ callbackUrl: `/${l}/compte/agents/a1` });
      assert.ok(kept.includes(`name="callbackUrl" value="/${l}/compte/agents/a1"`), `${l}: a vox callbackUrl is kept`);
      for (const bad of ["//evil.example", "https://evil.example", "/\\evil.example", "/%2F%2Fevil.example"]) {
        const html = await render({ callbackUrl: bad });
        assert.ok(html.includes(`name="callbackUrl" value="/${l}/compte/agents"`), `${l}: ${bad} → agents`);
        assert.ok(!html.includes("evil.example"), `${l}: ${bad} never rendered`);
      }
      // Signed in: straight to the safe callbackUrl.
      assert.equal(redirectTarget(await thrown(() => renderSignInPage(l, { callbackUrl: `/${l}/aide` }, pageDeps({ userId: "u1" })))), `/${l}/aide`);
      assert.equal(redirectTarget(await thrown(() => renderSignInPage(l, { callbackUrl: "//evil.example" }, pageDeps({ userId: "u1" })))), voxHref(l, "agents"));
    }
    // The action re-checks the callbackUrl it gets back from the browser.
    for (const [cb, want] of [["/en/aide", "/en/aide"], ["//evil.example", "/en/compte/agents"], ["https://evil.example", "/en/compte/agents"], ["/%5Cevil.example", "/en/compte/agents"]]) {
      const d = authDeps();
      assert.equal(redirectTarget(await thrown(() => voxSignIn("en", fd({ email: "a@example.test", password: "p", callbackUrl: cb }), d.deps))), want, `action: ${cb}`);
    }
    for (const l of VOX_LOCALES) assert.doesNotMatch(VOX_MESSAGES[l].Vox.auth.signIn.authError, /\{/, `${l}: the error sentence takes no argument (never the code)`);
  }
  console.log("  ✓ connexion query: ?error → one sentence (code never rendered), ?notice=exists, callbackUrl relative vox path only (open-redirect attempts refused)");

  // ── 6c. Sign-ups closed (server guard: "signup_unavailable") + resend not sent ──
  {
    const { resendMessage } = await import("../../components/vox/VerifyEmailForm");
    const { resendSignupCode } = await import("../../lib/auth/signup-code-client");
    const { SIGNUP_UNAVAILABLE, signUpUnavailableNotice } = await import("../../components/vox/auth-state");
    const { SignUpForm } = await import("../../components/vox/SignUpForm");
    const { AuthNotice } = await import("../../components/vox/AuthPanel");
    const ERROR_CLASS = "vx-auth__notice--error";
    // (1) the e-mail action: the server's outcome passes through as is, no sign-in.
    const a = authDeps();
    const d: VoxSignUpDeps = { ...a.deps, signup: async () => ({ ok: false, error: SIGNUP_UNAVAILABLE }) as unknown as SignupOutcome, ip: async () => "192.0.2.1" };
    assert.deepEqual(await voxSignUp("fr", fd({ email: "x@example.test", password: "mock-password" }), d), { error: "signup_unavailable", email: "x@example.test" });
    assert.equal(a.calls.signIn.length + a.calls.redirect.length, 0, "no sign-in, no redirect (no retry loop)");
    // (2) Google's landing: /inscription?notice=signup_unavailable, that ONE code only.
    assert.equal(signUpUnavailableNotice("signup_unavailable"), true);
    for (const v of [undefined, "", "x", "SIGNUP_UNAVAILABLE", ["signup_unavailable"], "signup_unavailable "]) assert.equal(signUpUnavailableNotice(v), false, `notice ${JSON.stringify(v)}`);
    for (const l of VOX_LOCALES) {
      const A = VOX_MESSAGES[l].Vox.auth;
      const calm = (html: string, what: string) => {
        assert.ok(html.includes(esc(A.signUp.unavailable)), `${l} ${what}: the calm notice`);
        assert.ok(/<p role="status" class="vx-auth__notice">/.test(html), `${l} ${what}: info tone (role status)`);
        assert.ok(!html.includes(ERROR_CLASS) && !/role="alert"/.test(html), `${l} ${what}: no red error style, no alert`);
        assert.ok(html.includes('name="email"') && html.includes('type="submit"'), `${l} ${what}: the form stays`);
        assert.ok(html.includes(`href="${SIGN_IN_PATH.vox(l)}"`), `${l} ${what}: the sign-in link stays`);
      };
      calm(wrap(l, (await renderSignUpPage(l, pageDeps(), { notice: "signup_unavailable" })) as ReactElement), "?notice=signup_unavailable");
      const plain = wrap(l, (await renderSignUpPage(l, pageDeps(), { notice: "<b>zz</b>" })) as ReactElement);
      assert.ok(!plain.includes(esc(A.signUp.unavailable)) && !plain.includes("zz"), `${l}: any other notice shows nothing, never rendered`);
      // The action's state reaches the form: same calm notice (mock action answering the closed state).
      const closedAction = async () => ({ error: "signup_unavailable" as const, email: "x@example.test" });
      // useActionState starts from {}: render the form as the action's answer would leave it.
      const formHtml = wrap(l, h(SignUpForm, { action: closedAction, unavailable: true }));
      calm(`${formHtml}<a href="${SIGN_IN_PATH.vox(l)}"></a>`, "form state");
      calm(`${wrap(l, h(SignUpForm, { action: closedAction, initial: { error: "signup_unavailable", email: "x@example.test" } }))}<a href="${SIGN_IN_PATH.vox(l)}"></a>`, "action state signup_unavailable");
      // /connexion: ?error=signup_unavailable is NOT special: the one neutral sentence, value never rendered.
      const conn = wrap(l, (await renderSignInPage(l, { error: "signup_unavailable" }, pageDeps())) as ReactElement);
      assert.ok(conn.includes(esc(A.signIn.authError)) && !conn.includes(esc(A.signUp.unavailable)) && !conn.includes("signup_unavailable"), `${l}: /connexion?error=signup_unavailable → the neutral sentence`);
    }
    // (3) /verification resend (neutral sign-up): every answer but a 429 is
    // the ONE neutral sentence, info tone, one request, no retry.
    for (const [status, body] of [[503, { ok: false, error: "signup_unavailable" }], [500, {}], [200, { ok: false }], [200, { ok: true }]] as const) {
      const b = fakeBrowser("https://vox.example.test/fr/verification", () => ({ status, body }));
      const r = await resendSignupCode("a@example.test", { fetch: b.fetchImpl });
      assert.equal(r, "sent", `resend ${status} ${JSON.stringify(body)} → the neutral sentence`);
      assert.equal(b.calls.length, 1, "one request, no retry");
      assert.deepEqual(resendMessage(r), { tone: "info", key: "resent" }, "info tone");
    }
    assert.deepEqual(resendMessage("rate_limited"), { tone: "info", key: "rateLimited" }, "a 429 is calm too");
    for (const l of VOX_LOCALES) {
      const html = wrap(l, h(AuthNotice, { tone: "info" }, VOX_MESSAGES[l].Vox.auth.verify.resent));
      assert.ok(!html.includes(ERROR_CLASS) && html.includes('role="status"'), `${l}: the resend notice is info, not error`);
    }
    assert.equal(VOX_MESSAGES.fr.Vox.auth.verify.resent, "Si un compte attend une vérification, un nouveau code arrive par e-mail. Un seul code par minute : attendez un peu avant d'en redemander un.");
    assert.equal(VOX_MESSAGES.en.Vox.auth.verify.resent, "If an account is waiting for verification, a new code is on its way by e-mail. Only one code a minute: wait a little before asking again.");
    assert.equal(VOX_MESSAGES.fr.Vox.auth.signUp.unavailable, "Les inscriptions ouvrent très bientôt.");
    assert.equal(VOX_MESSAGES.en.Vox.auth.signUp.unavailable, "Sign-ups open very soon.");
    const verifySrc = src("components/vox/VerifyEmailForm.tsx").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(verifySrc, /setInterval|setTimeout/, "no automatic resend");
    // (4) the reset request stays neutral with a 503.
    assert.equal(forgotOutcome(503, { ok: false, error: "signup_unavailable" }), "sent", "reset request 503 → the same neutral sentence");
  }
  console.log("  ✓ sign-ups closed: calm info notice (action + Google ?notice), /connexion ?error stays neutral, resend not-sent calm, reset request 503 neutral");

  // ── 6d. Google only when Auth.js runs per host (perHostAuth) ───────────────
  {
    const { defaultVoxAuthPageDeps } = await import("../../app/vox-site/[locale]/auth-deps");
    const VALID = "reception=aitamara.example.com;vox=vox.aitamara.example.com";
    const ENVS: { name: string; env: Record<string, string | undefined>; google: boolean }[] = [
      { name: "AUTH_URL set + valid SITE_HOSTS", env: { SITE_HOSTS: VALID, AUTH_URL: "https://aitamara.example.com" }, google: false },
      { name: "NEXTAUTH_URL alone + valid SITE_HOSTS", env: { SITE_HOSTS: VALID, NEXTAUTH_URL: "https://aitamara.example.com" }, google: false },
      { name: "SITE_HOSTS unset", env: {}, google: false },
      { name: "SITE_HOSTS invalid", env: { SITE_HOSTS: "garbage;;=" }, google: false },
      { name: "SITE_HOSTS without reception", env: { SITE_HOSTS: "vox=vox.aitamara.example.com" }, google: false },
      { name: "valid SITE_HOSTS, no AUTH_URL / NEXTAUTH_URL", env: { SITE_HOSTS: VALID }, google: true },
    ];
    const KEYS = ["SITE_HOSTS", "AUTH_URL", "NEXTAUTH_URL"] as const;
    const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    try {
      for (const { name, env, google } of ENVS) {
        for (const k of KEYS) {
          if (env[k] === undefined) delete process.env[k];
          else process.env[k] = env[k];
        }
        // The REAL server wiring (auth-deps.ts → perHostAuth()), then the render.
        const real = await defaultVoxAuthPageDeps();
        assert.equal(real.googleOnThisSite, google, `${name}: googleOnThisSite`);
        const d = { ...pageDeps(), googleOnThisSite: real.googleOnThisSite };
        for (const l of VOX_LOCALES) {
          const A = VOX_MESSAGES[l].Vox.auth;
          const pages: [string, string][] = [
            ["sign-in", wrap(l, (await renderSignInPage(l, {}, d)) as ReactElement)],
            ["sign-up", wrap(l, (await renderSignUpPage(l, d)) as ReactElement)],
          ];
          for (const [page, html] of pages) {
            assert.equal(html.includes(esc(A.google)), google, `${name} ${l} ${page}: Google button ${google ? "shown" : "hidden"}`);
            assert.equal(html.includes('class="vx-auth__or"'), google, `${name} ${l} ${page}: separator ${google ? "shown" : "hidden"}`);
            assert.equal(/<div class="vx-panel vx-auth__panel" data-auth-card=""><form/.test(html), !google, `${name} ${l} ${page}: ${google ? "Google first" : "the e-mail form first, no gap"}`);
          }
        }
      }
    } finally {
      for (const k of KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
    // The client never reads these env vars: no client module names them.
    const { readdirSync } = await import("node:fs");
    const clientFiles = [path.join(ROOT, "components", "vox"), path.join(ROOT, "app", "vox-site")]
      .flatMap((dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name)))
      .filter((f) => /\.(tsx?|jsx?)$/.test(f) && /^["']use client["'];/.test(readFileSync(f, "utf8").trimStart()));
    assert.ok(clientFiles.length >= 8, "the client files are seen");
    for (const f of clientFiles) {
      assert.doesNotMatch(readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, ""), /AUTH_URL|NEXTAUTH_URL|SITE_HOSTS|site-auth/, `${path.relative(ROOT, f)}: no auth env in a client file`);
    }
    assert.match(src("app/vox-site/[locale]/auth-deps.ts"), /googleOnThisSite: perHostAuth\(\),/, "computed on the server with perHostAuth()");
  }
  console.log("  ✓ google per host: hidden with AUTH_URL / NEXTAUTH_URL / no valid SITE_HOSTS (button + separator), shown when per-host; no client reads the env");

  // ── 6e. "auth_unavailable" (server refuses vox auth actions while per-host auth is off) ──
  {
    const { SignInForm } = await import("../../components/vox/SignInForm");
    const { SignUpForm } = await import("../../components/vox/SignUpForm");
    const REFUSAL = { ok: false, error: "auth_unavailable" };
    // Sign-in action: returned or thrown, the same calm state; no redirect.
    for (const signIn of [async () => REFUSAL, async () => Promise.reject(REFUSAL)]) {
      const a = authDeps({ signIn });
      assert.deepEqual(await voxSignIn("fr", fd({ email: "a@example.test", password: "p" }), a.deps), { error: "auth_unavailable", email: "a@example.test" });
      assert.equal(a.calls.redirect.length, 0);
    }
    // Sign-up action: the outcome's code passes through.
    const a = authDeps();
    const d: VoxSignUpDeps = { ...a.deps, signup: async () => REFUSAL as unknown as SignupOutcome, ip: async () => "192.0.2.1" };
    assert.deepEqual(await voxSignUp("en", fd({ email: "x@example.test", password: "p" }), d), { error: "auth_unavailable", email: "x@example.test" });
    assert.equal(a.calls.signIn.length + a.calls.redirect.length, 0);
    for (const l of VOX_LOCALES) {
      const A = VOX_MESSAGES[l].Vox.auth;
      const noop = async <S,>(s: S) => s;
      const signInHtml = wrap(l, h(SignInForm, { locale: l, action: noop, notice: null, callbackUrl: `/${l}/compte/agents`, initial: { error: "auth_unavailable", email: "a@example.test" } }));
      assert.ok(signInHtml.includes(esc(A.signIn.unavailable)) && /<p role="status" class="vx-auth__notice">/.test(signInHtml), `${l}: /connexion → the calm sign-in notice`);
      assert.ok(!signInHtml.includes("vx-auth__notice--error") && !/role="alert"/.test(signInHtml), `${l}: /connexion → no red error`);
      assert.ok(!signInHtml.includes("auth_unavailable"), `${l}: the raw code is never rendered`);
      assert.ok(signInHtml.includes('name="password"') && signInHtml.includes('type="submit"'), `${l}: the form stays`);
      const signUpHtml = wrap(l, h(SignUpForm, { action: noop, initial: { error: "auth_unavailable", email: "x@example.test" } }));
      assert.ok(signUpHtml.includes(esc(A.signUp.unavailable)) && !signUpHtml.includes("vx-auth__notice--error") && !signUpHtml.includes("auth_unavailable"), `${l}: /inscription → the calm sign-up notice`);
      // Another error still shows its red sentence (the calm path is only these codes).
      const other = wrap(l, h(SignInForm, { locale: l, action: noop, notice: null, callbackUrl: `/${l}/compte/agents`, initial: { error: "credentials" } }));
      assert.ok(other.includes("vx-auth__notice--error") && !other.includes(esc(A.signIn.unavailable)), `${l}: credentials stays an error`);
    }
    assert.equal(VOX_MESSAGES.fr.Vox.auth.signIn.unavailable, "La connexion ouvre très bientôt.");
    assert.equal(VOX_MESSAGES.en.Vox.auth.signIn.unavailable, "Sign-in opens very soon.");
  }
  console.log("  ✓ auth_unavailable: calm notices on /connexion and /inscription (returned or thrown), never the raw code");

  // ── 7. The header ─────────────────────────────────────────────────────────
  const signOut = async () => {};
  for (const l of VOX_LOCALES) {
    const N = VOX_MESSAGES[l].Vox.shell.nav;
    const out = wrap(l, h(VoxHeader, { locale: l }));
    assert.ok(out.includes(`href="${voxHref(l, "login")}"`) && out.includes(`href="${voxHref(l, "signup")}"`), `${l}: signed out → Connexion + Créer un compte`);
    assert.ok(!out.includes(esc(N.signOut)) && !out.includes(`href="${voxHref(l, "agents")}"`), `${l}: signed out → no account links`);
    const inn = wrap(l, h(VoxHeader, { locale: l, signedIn: true, signOutAction: signOut }));
    assert.ok(inn.includes(`href="${voxHref(l, "agents")}"`) && inn.includes(esc(N.agents)), `${l}: signed in → Mes agents`);
    assert.ok(inn.includes(esc(N.signOut)) && /<form[^>]*>[\s\S]*<button type="submit"/.test(inn), `${l}: signed in → a sign-out form`);
    assert.ok(!inn.includes(`href="${voxHref(l, "login")}"`) && !inn.includes(`href="${voxHref(l, "signup")}"`), `${l}: signed in → no Connexion / Créer un compte`);
  }
  // The session read: an id → signed in; none, empty or a failure → signed out.
  assert.equal(await voxSignedIn(async () => ({ user: { id: "u1" } })), true);
  for (const read of [async () => null, async () => ({ user: { id: "" } }), async () => ({}), async () => Promise.reject(new Error("no secret"))]) {
    assert.equal(await voxSignedIn(read), false);
  }
  assert.equal(await voxSessionUserId(async () => ({ user: { id: "u9" } })), "u9");
  // F4: the layout reads the id once (signed-in state + the display zone);
  // signedIn = id !== null is exactly voxSignedIn, and the read fails open.
  for (const read of [async () => null, async () => ({ user: { id: "" } }), async () => ({}), async () => Promise.reject(new Error("no secret"))]) {
    assert.equal(await voxSessionUserId(read), null);
  }
  const layoutSrc = src("app/vox-site/[locale]/layout.tsx");
  assert.match(layoutSrc, /const userId = await voxSessionUserId\(\);\s*const signedIn = userId !== null;/, "the layout reads the session on the server");
  assert.match(layoutSrc, /<VoxHeader locale=\{locale\} signedIn=\{signedIn\} signOutAction=\{voxSignOutAction\.bind\(null, locale\)\} \/>/);
  console.log("  ✓ header: signed out Connexion / Créer un compte; signed in Mes agents / Se déconnecter; session read fails open");

  // ── 8. No third-party or inline script in the auth files ─────────────────
  const AUTH_FILES = [
    "components/vox/AuthPanel.tsx",
    "components/vox/ForgotPasswordForm.tsx",
    "components/vox/GoogleButton.tsx",
    "components/vox/ResetPasswordForm.tsx",
    "components/vox/SignInForm.tsx",
    "components/vox/SignUpForm.tsx",
    "components/vox/VerifyEmailForm.tsx",
    "components/vox/auth-client.ts",
    "app/vox-site/[locale]/auth-render.tsx",
    `app/vox-site/[locale]/${RESET_PASSWORD_PATH.vox("fr").split("/")[2]}/page.tsx`,
  ];
  for (const f of AUTH_FILES) {
    const s = src(f);
    assert.doesNotMatch(s, /<script\b|next\/script|dangerouslySetInnerHTML|new Function|eval\(/, `${f}: no script of its own`);
    assert.doesNotMatch(s, /fetch\(\s*["'`]https?:/, `${f}: no request to another origin`);
    assert.doesNotMatch(s, /wa\.me|whatsapp|voxSupportHref/i, `${f}: no WhatsApp`);
  }
  console.log("  ✓ sources: no inline / third-party script, no cross-origin request, no WhatsApp");

  // ── 8b. The sign-in path is lib/auth/sign-in-path.ts SIGN_IN_PATH.vox ─────
  {
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
    const offenders = (files: { file: string; src: string }[]) =>
      files.flatMap(({ file, src: s }) => {
        const code = strip(s);
        const out: string[] = [];
        if (/["'`]\/connexion\b|\/connexion["'`?]/.test(code) && !file.endsWith(path.join("components", "vox", "routes.ts"))) out.push(`${file}: a /connexion literal`);
        if (/voxHref\([^,]+,\s*["']login["']\)/.test(code)) out.push(`${file}: voxHref(…, "login") instead of SIGN_IN_PATH.vox`);
        // #519: the vox sign-up path has ONE owner too, lib/auth/sign-in-path.ts signUpPath("vox", l).
        if (/["'`]\/inscription\b|\/inscription["'`?]/.test(code) && !file.endsWith(path.join("components", "vox", "routes.ts"))) out.push(`${file}: an /inscription literal`);
        if (/voxHref\([^,]+,\s*["']signup["']\)/.test(code)) out.push(`${file}: voxHref(…, "signup") instead of signUpPath("vox", …)`);
        return out;
      });
    const VOX_SOURCES = voxSources(ROOT);
    assert.deepEqual(offenders(VOX_SOURCES), [], "the vox sign-in / sign-up paths are SIGN_IN_PATH.vox / signUpPath(\"vox\", …), written once (components/vox/routes.ts VOX_PATHS)");
    assert.ok(existsSync(path.join(VOX_APP, SIGN_IN_PATH.vox("fr").split("/")[2], "page.tsx")), "the sign-in route folder is SIGN_IN_PATH.vox's segment");
    for (const l of VOX_LOCALES) assert.equal(SIGN_IN_PATH.vox(l), `/${l}${VOX_PATHS.login}`);
    // Mutants: a literal or a voxHref(…, "login") is caught.
    assert.equal(offenders([{ file: "components/vox/X.tsx", src: 'router.replace("/fr/connexion?notice=reset")' }]).length, 1);
    assert.equal(offenders([{ file: "components/vox/X.tsx", src: "redirect(`/${l}/connexion`)" }]).length, 1);
    assert.equal(offenders([{ file: "components/vox/X.tsx", src: 'href={voxHref(locale, "login")}' }]).length, 1);
    assert.equal(offenders([{ file: "components/vox/X.tsx", src: "// see /connexion\nconst a = SIGN_IN_PATH.vox(l);" }]).length, 0, "a comment is fine");
  }
  console.log("  ✓ sign-in path: SIGN_IN_PATH.vox everywhere, no /connexion literal outside routes.ts");

  // ── 8c. #507: the vox keep-alive (signed in only, same-origin ping) ──────
  {
    const { attachSessionKeepAlive, pingSession, SESSION_ACTIVITY_EVENTS, SESSION_PING_EVERY_MS, SESSION_PING_PATH } = await import("../../lib/auth/session-keepalive");
    // The ping: Auth.js's own session endpoint on this origin.
    assert.ok(SESSION_PING_PATH.startsWith("/") && !SESSION_PING_PATH.startsWith("//") && !/^[a-z]+:/i.test(SESSION_PING_PATH), "the ping URL is same-origin");
    assert.ok(SESSION_PING_PATH.startsWith(`${VOX_AUTH_BASE_PATH}/`), "the ping is auth.ts's basePath (no new route)");
    const pinged: { url: string; init?: RequestInit }[] = [];
    pingSession(async (u, i) => (pinged.push({ url: u, init: i }), new Response("{}")));
    assert.deepEqual(pinged.map((p) => [p.url, p.init?.credentials, p.init?.cache]), [[SESSION_PING_PATH, "same-origin", "no-store"]]);
    // The throttle over activity events; detach removes every listener.
    const listeners = new Map<string, () => void>();
    const target = { addEventListener: (t: string, l: () => void) => void listeners.set(t, l), removeEventListener: (t: string) => void listeners.delete(t) };
    let clock = 1_000_000;
    let pings = 0;
    const detach = attachSessionKeepAlive(target, { now: () => clock, ping: () => void pings++ });
    assert.deepEqual([...listeners.keys()].sort(), [...SESSION_ACTIVITY_EVENTS].sort(), "listens to the activity events");
    listeners.get("keydown")!();
    assert.equal(pings, 0, "activity right after the page load (which renewed): no ping");
    clock += SESSION_PING_EVERY_MS;
    listeners.get("mousedown")!();
    listeners.get("scroll")!();
    assert.equal(pings, 1, "one ping per interval of activity");
    clock += SESSION_PING_EVERY_MS - 1;
    listeners.get("touchstart")!();
    assert.equal(pings, 1, "throttled");
    detach();
    assert.equal(listeners.size, 0, "detached");
    // Mounted by the vox layout for a signed-in visitor only; same module as reception's IdleWatcher.
    const layout = src("app/vox-site/[locale]/layout.tsx");
    assert.match(layout, /\{signedIn \? <SessionKeepAlive \/> : null\}/, "mounted only when the server says signed in");
    assert.equal(layout.match(/<SessionKeepAlive/g)?.length, 1, "mounted once");
    const ka = src("components/vox/SessionKeepAlive.tsx");
    assert.match(ka, /attachSessionKeepAlive\(window/);
    assert.doesNotMatch(ka.replace(/^\s*\/\/.*$/gm, ""), /fetch\(|https?:/, "no request of its own: the shared ping");
    assert.match(src("components/IdleWatcher.tsx"), /pingSession\(\)/, "reception's IdleWatcher pings through the same module");
  }
  console.log("  ✓ keep-alive: same-origin ping (auth.ts basePath), throttled on activity, mounted only when signed in");

  // ── 9. Mutant: the order check sees a token read without a scrub ──────────
  // (The source mutants of the other rules were run by hand on the real
  // files; see the V4 report.)
  {
    const late = fakeBrowser(`https://vox.example.test/fr/x#token=${TOKEN}`, () => ({ status: 200, body: { ok: true } }));
    const noScrub = (w: ResetWindow) => new URLSearchParams(w.location.hash.slice(1)).get("token");
    await resetFlow(late.win, late.fetchImpl, "p", noScrub);
    assert.notEqual(late.calls[0].hashAtCall, "", "mutant (no scrub) is caught: the fragment is still there at the request");
  }
  console.log("  ✓ mutant: a token read without the scrub is caught by the order check");

  // ── 9. The reset page never assumes the signed-in visitor owns the link (VP, 01/12) ──
  // A reset link may be another person's on a shared machine: no "your account"
  // wording on the reset page, and the form never reads the session's e-mail.
  {
    for (const l of ["fr", "en"] as const) {
      const A = VOX_MESSAGES[l].Vox.auth;
      const resetCopy = JSON.stringify({ reset: A.reset, title: A.meta.resetTitle, description: A.meta.resetDescription });
      assert.ok(!/votre compte|your account/i.test(resetCopy), `${l}: reset copy assumes the visitor owns the account`);
    }
    const formSrc = readFileSync(path.join(ROOT, "components/vox/ResetPasswordForm.tsx"), "utf8");
    assert.ok(!/useSession|getSession|session\.user|\bemail\b/.test(formSrc.replace(/\/\/.*$/gm, "")), "reset form must not read the session or an e-mail");
    console.log("ok: reset page never assumes the link's owner");
  }

  // ── 8c. No REDIRECTING signIn / signOut anywhere in the vox tree (VP) ─────
  // While AUTH_URL is set, a redirecting Auth.js signIn / signOut builds its
  // Location on AUTH_URL's origin (aitamara.com): a vox visitor would land on
  // reception. Every real call (imported from "@/auth" or "next-auth/react")
  // must carry redirect: false and navigate to a vox path itself.
  {
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
    // The argument text of a call starting at index i (the "(" position), balanced.
    const argsAt = (code: string, i: number) => {
      let depth = 0;
      for (let j = i; j < code.length; j++) {
        if (code[j] === "(") depth++;
        else if (code[j] === ")" && --depth === 0) return code.slice(i + 1, j);
      }
      return code.slice(i + 1);
    };
    const redirectingCalls = (files: { file: string; src: string }[]) =>
      files.flatMap(({ file, src: s }) => {
        const code = strip(s);
        const imported = new Set<string>();
        for (const m of code.matchAll(/import\s*\{([^}]*)\}\s*from\s*["'](?:@\/auth|next-auth\/react)["']/g)) {
          for (const part of m[1].split(",")) {
            const [name, alias] = part.trim().split(/\s+as\s+/);
            if (name === "signIn" || name === "signOut") imported.add((alias ?? name).trim());
          }
        }
        const out: string[] = [];
        for (const fn of imported) {
          for (const m of code.matchAll(new RegExp(`(?<![.\\w])${fn}\\(`, "g"))) {
            const args = argsAt(code, (m.index ?? 0) + fn.length);
            if (!/\bredirect\s*:\s*false\b/.test(args)) out.push(`${file}: ${fn}(${args.trim().slice(0, 60)}) without redirect: false`);
          }
        }
        return out;
      });
    const VOX_TREE = voxSources(ROOT);
    assert.deepEqual(redirectingCalls(VOX_TREE), [], "every vox signIn / signOut carries redirect: false (a redirecting one lands on AUTH_URL's origin)");
    // The guard itself, on synthetic sources (it must catch each shape).
    const bad = [
      `import { signOut } from "@/auth";\nawait signOut();`,
      `import { signOut } from "@/auth";\nawait signOut({ redirectTo: "/fr" });`,
      `import { signIn } from "next-auth/react";\nsignIn("google", { callbackUrl: "/fr" });`,
      `import { signIn as si } from "@/auth";\nawait si("credentials", { email, password });`,
      `import { signIn } from "@/auth";\nawait signIn("credentials", { email, redirect: true });`,
    ];
    for (const src of bad) assert.equal(redirectingCalls([{ file: "x.ts", src }]).length, 1, `the guard catches: ${src.split("\n")[1]}`);
    const ok = [
      `import { signOut } from "@/auth";\nawait signOut({ redirect: false });`,
      `import { signIn } from "@/auth";\nsignIn("credentials", { email, password, redirect: false });`,
      `const deps = { signOut(): Promise<unknown> };\nawait deps.signOut();`,
    ];
    for (const src of ok) assert.equal(redirectingCalls([{ file: "x.ts", src }]).length, 0, `the guard allows: ${src.split("\n")[1]}`);
    console.log("  ✓ no redirecting signIn / signOut in the vox tree (redirect: false everywhere; guard proven on 5 bad / 3 good shapes)");
  }

  // ── 8d. auth_unavailable has one owner: lib/auth/site-auth.ts (#521) ─────
  {
    const site = await import("../../lib/auth/site-auth");
    const state = await import("../../components/vox/auth-state");
    assert.equal(state.AUTH_UNAVAILABLE, site.AUTH_UNAVAILABLE.error, "the page-state code equals the server's AUTH_UNAVAILABLE.error");
    assert.match(src(path.join("app", "vox-site", "[locale]", "auth-core.ts")), /isAuthUnavailable\(/, "auth-core recognises the refusal with the server's isAuthUnavailable");
    console.log("  ✓ auth_unavailable: the server's AUTH_UNAVAILABLE / isAuthUnavailable are the owners");
  }

  console.log("vox-auth: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});


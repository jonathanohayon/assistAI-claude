// Reception's password-reset pages (the request page /<locale>/forgot-password
// and the reset page at RESET_PASSWORD_PATH.reception, which leads shares):
//   1. routes: the reset page lives at RESET_PASSWORD_PATH.reception with its
//      own root layout and imports the constant; the request page at
//      FORGOT_PASSWORD_PATH.reception; /<locale>/login links it;
//   2. the token: read from the fragment, the URL scrubbed BEFORE the first
//      request, POSTed in the body only (never in a URL, another field, the
//      HTML, storage or a log);
//   3. the REAL proxy: the reset page is served as is (no redirect, no
//      rewrite: 200) with Referrer-Policy no-referrer, the reset CSP and
//      no-store, on reception (both hosts, SITE_HOSTS unset too) and on leads;
//   4. the request page: an account or none → the same outcome and the same
//      UI; invalid_email / 429 / other each mapped;
//   5. the confirm answers each mapped (bad / used / expired token → ONE
//      neutral state), the form's own checks (too short, mismatch), success →
//      the sign-in page with the notice;
//   6. the rendered pages: locale from the cookie / Accept-Language, he →
//      dir="rtl", the Latin brand, noindex, no third-party resource;
//      fr / en / he parity of the copy;
//   7. each rule is shown to fail on a mutant.
// Mock data only (example.test addresses, a made-up token). Run with:
//   npx tsx scripts/tests/reception-password-reset.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { pickLocale } from "../../lib/request-locale";
import { MIN_PASSWORD_LENGTH } from "../../lib/auth/password-rules";
import { FORGOT_PASSWORD_PATH, SIGN_IN_PATH } from "../../lib/auth/sign-in-path";
import {
  checkNewPasswordPair,
  confirmReset,
  forgotOutcome,
  requestReset,
  resetOutcome,
  takeResetToken,
  type ResetWindow,
} from "../../lib/password-reset/client";
import { RESET_PAGE_CSP } from "../../lib/password-reset/page-headers";
import { RESET_PASSWORD_PATH, RESET_TOKEN_TTL_MINUTES } from "../../lib/password-reset/policy";
import { setRequestHeaders } from "./lib/site-render-harness";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const src = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const LOCALES = ["fr", "en", "he"] as const;
type Locale = (typeof LOCALES)[number];
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const messages = (l: string) => JSON.parse(src(`messages/${l}.json`)) as Record<string, Record<string, Record<string, string>>>;
const PR = (l: string) => messages(l).PasswordReset;
const LOGIN = (l: string) => messages(l).Login as unknown as Record<string, string>;

const TOKEN = "Q".repeat(20) + "z".repeat(20) + "-_7"; // 43 base64url characters, made up
const RESET_SEG = RESET_PASSWORD_PATH.reception.slice(1);

/** true when `fn` throws (an assertion): the mutant is caught. */
async function caught(fn: () => unknown | Promise<unknown>): Promise<boolean> {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
}

// ── fakes ────────────────────────────────────────────────────────────────────
type Call = { url: string; method: string; body: string; hashAtCall: string; hrefAtCall: string };
function fakeBrowser(href: string, answer: (c: Call) => { status: number; body: unknown }) {
  const url = new URL(href);
  const calls: Call[] = [];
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
      replaceState(_d, _u, next) {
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
    const c: Call = { url: u, method: init?.method ?? "GET", body: String(init?.body ?? ""), hashAtCall: url.hash, hrefAtCall: url.href };
    calls.push(c);
    const a = answer(c);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "Content-Type": "application/json" } });
  };
  return { win, calls, fetchImpl };
}

type Take = typeof takeResetToken;
type Confirm = typeof confirmReset;
/** The reset form's flow (ResetPasswordForm): take the token on mount, then submit. */
async function resetFlow(href: string, impl: { take: Take; confirm: Confirm }) {
  const b = fakeBrowser(href, () => ({ status: 200, body: { ok: true, signInRequired: true } }));
  const token = impl.take(b.win);
  const outcome = token ? await impl.confirm(token, "mock-password-1", { fetch: b.fetchImpl }) : "no-token";
  return { ...b, outcome };
}

/** Rule 2: the token never leaves except as the body's `token` field, and is scrubbed first. */
async function assertTokenRule(impl: { take: Take; confirm: Confirm }) {
  const r = await resetFlow(`https://aitamara.example.test${RESET_PASSWORD_PATH.reception}#token=${TOKEN}`, impl);
  assert.equal(r.outcome, "ok");
  assert.equal(r.calls.length, 1, "one request");
  const c = r.calls[0];
  assert.equal(c.hashAtCall, "", "the fragment is gone before the first request");
  assert.ok(!c.hrefAtCall.includes(TOKEN), "the page URL holds no token at the first request");
  assert.ok(!r.win.href().includes(TOKEN), "nor after");
  assert.equal(new URL(r.win.href()).pathname, RESET_PASSWORD_PATH.reception, "the URL is the bare reset path");
  assert.equal(c.url, "/api/auth/password-reset/confirm", "same origin, no query");
  assert.ok(!c.url.includes(TOKEN), "never in a request URL");
  assert.equal(c.method, "POST");
  const body = JSON.parse(c.body) as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ["newPassword", "token"]);
  assert.equal(body.token, TOKEN, "the token travels in the body's token field");
  for (const [k, v] of Object.entries(body)) if (k !== "token") assert.ok(!String(v).includes(TOKEN), `never in ${k}`);
}

/** Rule 4: an address with an account and one without → the same outcome. */
async function assertNeutralRequest(outcomeOf: typeof forgotOutcome) {
  const known = await requestReset("owner@example.test", { fetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }) });
  const unknown = await requestReset("nobody@example.test", { fetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }) });
  assert.equal(known, unknown, "the same outcome for an account and none");
  for (const body of [{ ok: true }, { ok: true, exists: false }, { ok: true, exists: true }, {}]) {
    assert.equal(outcomeOf(200, body), "sent", `200 ${JSON.stringify(body)} reads sent`);
  }
}

async function main() {
  // ── 1. Routes ─────────────────────────────────────────────────────────────
  assert.equal(RESET_PASSWORD_PATH.reception.split("/").length, 2, "the reset path has no locale prefix");
  assert.ok(existsSync(path.join(ROOT, "app", RESET_SEG, "page.tsx")), "the reset page lives at RESET_PASSWORD_PATH.reception");
  assert.ok(existsSync(path.join(ROOT, "app", RESET_SEG, "layout.tsx")), "with its own root layout (not under [locale], never redirected)");
  const pageSrc = src(`app/${RESET_SEG}/page.tsx`);
  assert.match(pageSrc, /import \{ RESET_PASSWORD_PATH \} from "@\/lib\/password-reset\/policy"/, "the page imports the constant");
  assert.match(pageSrc, /path=\{RESET_PASSWORD_PATH\.reception\}/, "and hands it to the form");
  for (const l of LOCALES) assert.equal(FORGOT_PASSWORD_PATH.reception(l), `/${l}/forgot-password`);
  const forgotSeg = FORGOT_PASSWORD_PATH.reception("fr").split("/")[2];
  assert.ok(existsSync(path.join(ROOT, "app", "[locale]", forgotSeg, "page.tsx")), "the request page lives at FORGOT_PASSWORD_PATH.reception");
  assert.match(src(`app/[locale]/${forgotSeg}/page.tsx`), /minutes=\{RESET_TOKEN_TTL_MINUTES\}/, "the TTL comes from policy.ts");
  // /<locale>/login: the link to the request page, and the post-reset notice.
  const loginSrc = src("app/[locale]/login/page.tsx");
  const loginLink = /<NextLink\s+href=\{FORGOT_PASSWORD_PATH\.reception\(locale\)\}[\s\S]*?\{t\("forgotLink"\)\}\s*<\/NextLink>/;
  assert.match(loginSrc, loginLink, "/login links the request page in its own locale");
  assert.ok(await caught(() => assert.match(loginSrc.replace("FORGOT_PASSWORD_PATH.reception(locale)", '"/forgot"'), loginLink)), "mutant: a hard-coded link is caught");
  assert.match(loginSrc, /notice === "reset" && !error && \([\s\S]*?role="status"[\s\S]*?\{t\("resetNotice"\)\}/, "/login shows the reset notice, as a status");
  console.log("  ✓ routes: reset page at RESET_PASSWORD_PATH.reception (own root layout), request page at FORGOT_PASSWORD_PATH, /login links it");

  // ── 2. The token ──────────────────────────────────────────────────────────
  await assertTokenRule({ take: takeResetToken, confirm: confirmReset });
  // Mutant A: the token is read but the URL is not scrubbed.
  const noScrub: Take = (w) => new URLSearchParams(w.location.hash.replace(/^#/, "")).get("token");
  assert.ok(await caught(() => assertTokenRule({ take: noScrub, confirm: confirmReset })), "mutant: no scrub is caught");
  // Mutant B: the URL is scrubbed only AFTER the request.
  let pending: ResetWindow | null = null;
  const lateScrub = {
    take: ((w) => ((pending = w), noScrub(w))) as Take,
    confirm: (async (t, p, d) => {
      const out = await confirmReset(t, p, d);
      pending?.history.replaceState(null, "", pending.location.pathname);
      return out;
    }) as Confirm,
  };
  assert.ok(await caught(() => assertTokenRule(lateScrub)), "mutant: a scrub after the request is caught");
  // Mutant C: the token in the query string.
  const inQuery: Confirm = (t, p, d) => confirmReset(t, p, { fetch: (u, i) => d.fetch(`${u}?token=${t}`, i) });
  assert.ok(await caught(() => assertTokenRule({ take: takeResetToken, confirm: inQuery })), "mutant: the token in a URL is caught");
  // Mutant D: the token copied into another body field.
  const extraField: Confirm = (t, p, d) => confirmReset(t, `${p}${t}`, d);
  assert.ok(await caught(() => assertTokenRule({ take: takeResetToken, confirm: extraField })), "mutant: the token in another field is caught");
  // No fragment / a fragment without a token: no request, the URL clean.
  for (const frag of ["", "#foo=1", "#token="]) {
    const r = await resetFlow(`https://aitamara.example.test${RESET_PASSWORD_PATH.reception}${frag}`, { take: takeResetToken, confirm: confirmReset });
    assert.equal(r.outcome, "no-token", `${frag || "no fragment"}: the invalid-link state`);
    assert.equal(r.calls.length, 0, `${frag || "no fragment"}: no request`);
    assert.ok(!r.win.href().includes("#"), `${frag || "no fragment"}: no fragment left`);
  }
  // The form's code: the token is taken FIRST on mount, kept in memory only.
  const formSrc = src("components/password-reset/ResetPasswordForm.tsx");
  const effect = formSrc.slice(formSrc.indexOf("useEffect(() => {"));
  assert.ok(effect.indexOf("holdToken()") > 0 && effect.indexOf("holdToken()") < effect.indexOf("setTimeout"), "the effect takes the token first");
  const code = formSrc.replace(/^\s*\/\/.*$/gm, "");
  const noLeak = (s: string) => assert.doesNotMatch(s, /localStorage|sessionStorage|document\.cookie|console\.|searchParams|\?token/, "never stored, logged or put in a URL");
  noLeak(code);
  assert.ok(await caught(() => noLeak(`${code}\nsessionStorage.setItem("t", token);`)), "mutant: storage is caught");
  // The server never sees the fragment: the rendered page holds no token.
  setRequestHeaders({ cookie: "NEXT_LOCALE=fr" });
  const html = await renderResetPage();
  assert.ok(!html.includes(TOKEN) && !/token=/.test(html), "no token in the rendered HTML");
  console.log("  ✓ token: from the fragment, URL scrubbed before the first request, body `token` only; 4 mutants caught");

  // ── 3. The real proxy: 200 as is, the reset headers, reception and leads ──
  await proxyChecks();

  // ── 4. The request page ──────────────────────────────────────────────────
  await assertNeutralRequest(forgotOutcome);
  const leaky: typeof forgotOutcome = (s, b) => (s === 200 && b.exists === false ? "generic" : forgotOutcome(s, b));
  assert.ok(await caught(() => assertNeutralRequest(leaky)), "mutant: an answer that depends on the account is caught");
  assert.equal(forgotOutcome(400, { ok: false, error: "invalid_email" }), "invalid_email");
  assert.equal(forgotOutcome(429, { ok: false, error: "rate_limited" }), "rate_limited");
  assert.equal(forgotOutcome(500, {}), "generic");
  assert.equal(await requestReset("a@example.test", { fetch: async () => Promise.reject(new Error("offline")) }), "generic");
  {
    const b = fakeBrowser("https://aitamara.example.test/fr/x", () => ({ status: 200, body: { ok: true } }));
    await requestReset("someone@example.test", { fetch: b.fetchImpl });
    assert.deepEqual([b.calls[0].method, b.calls[0].url, JSON.parse(b.calls[0].body)], ["POST", "/api/auth/password-reset/request", { email: "someone@example.test" }]);
  }
  // The UI: the "sent" state reads only the outcome and the TTL (no address).
  const forgotSrc = src("components/password-reset/ForgotPasswordForm.tsx");
  assert.match(forgotSrc, /if \(outcome === "sent"\) \{\s*return \(\s*<>\s*<Notice tone="info">\{t\("sent", \{ minutes \}\)\}<\/Notice>/, "one neutral sentence, with the TTL");
  assert.equal(PR("fr").forgot.sent, "Si un compte existe pour cette adresse, vous allez recevoir un e-mail avec un lien. Le lien est valable {minutes} minutes.");
  for (const l of LOCALES) {
    assert.match(PR(l).forgot.sent, /\{minutes\}/, `${l}: the TTL is a placeholder (never hard-coded)`);
    assert.doesNotMatch(JSON.stringify(PR(l)), /inconnu|n'existe pas|unknown (?:address|e-?mail)|no account (?:for|with)|does not exist|\b30\b/i, `${l}: no "unknown address", no hard-coded TTL`);
  }
  // The rendered request page, each locale: the form, no address echoed.
  for (const l of LOCALES) {
    const out = await renderForgotPage(l);
    assert.ok(out.includes(esc(PR(l).forgot.title)) && /<input[^>]*name="email"/.test(out), `${l}: the request form`);
    assert.ok(out.includes(`href="${SIGN_IN_PATH.reception(l)}"`), `${l}: back to the sign-in page`);
    // The lede states the link's life from the constant (and is long enough to read as a page).
    assert.ok(PR(l).forgot.lede.includes("{minutes}"), `${l}: the lede interpolates {minutes}`);
    assert.ok(out.includes(`${RESET_TOKEN_TTL_MINUTES}`), `${l}: the TTL from RESET_TOKEN_TTL_MINUTES is on the page`);
  }
  console.log("  ✓ request: an account or none → the same 'sent' state; invalid_email / 429 / other mapped; 1 mutant caught");

  // ── 5. The confirm answers and the form's checks ─────────────────────────
  const TABLE: [number, unknown, string][] = [
    [200, { ok: true, signInRequired: true }, "ok"],
    [400, { ok: false, error: "invalid_token" }, "invalid_token"],
    [400, { ok: false, error: "too_short" }, "too_short"],
    [429, { ok: false, error: "rate_limited" }, "rate_limited"],
    [400, { ok: false, error: "other" }, "generic"],
    [500, {}, "generic"],
    [200, { ok: false }, "generic"],
  ];
  const assertTable = (fn: typeof resetOutcome) => {
    for (const [s, b, want] of TABLE) assert.equal(fn(s, b as Record<string, unknown>), want, `${s} ${JSON.stringify(b)} → ${want}`);
  };
  assertTable(resetOutcome);
  assert.ok(await caught(() => assertTable((s, b) => (s === 400 ? "invalid_token" : resetOutcome(s, b)))), "mutant: too_short read as an invalid link is caught");
  assert.equal(await confirmReset(TOKEN, "x", { fetch: async () => Promise.reject(new Error("offline")) }), "generic");
  // The reset could not be done (a 500 that isn't JSON): "try again in a moment",
  // never the invalid link, and the link stays usable on the page.
  assert.equal(await confirmReset(TOKEN, "x", { fetch: async () => new Response("<html></html>", { status: 500 }) }), "generic");
  assert.match(code, /else setNotice\(outcome\);/);
  assert.match(code, /notice === "generic" \? <Notice tone="error">\{t\("generic"\)\}<\/Notice>/);
  const RETRY = { fr: /Réessayez dans un instant/, en: /try again in a moment/i, he: /נסו שוב בעוד רגע/ };
  for (const l of LOCALES) assert.match(PR(l).reset.generic, RETRY[l as keyof typeof RETRY], `${l}: try again in a moment`);
  assert.equal(checkNewPasswordPair("a".repeat(MIN_PASSWORD_LENGTH - 1), "a".repeat(MIN_PASSWORD_LENGTH - 1), MIN_PASSWORD_LENGTH), "too_short");
  assert.equal(checkNewPasswordPair("a".repeat(MIN_PASSWORD_LENGTH), "b".repeat(MIN_PASSWORD_LENGTH), MIN_PASSWORD_LENGTH), "mismatch");
  assert.equal(checkNewPasswordPair("a".repeat(MIN_PASSWORD_LENGTH), "a".repeat(MIN_PASSWORD_LENGTH), MIN_PASSWORD_LENGTH), "ok");
  // The form: the min from password-rules; each outcome to its state.
  assert.match(formSrc, /import \{ MIN_PASSWORD_LENGTH \} from "@\/lib\/auth\/password-rules"/);
  assert.doesNotMatch(code, /minLength=\{\d|[^_]\b8\b/, "the minimum is never hard-coded");
  assert.match(code, /if \(outcome === "ok"\) \{\s*heldToken = null;\s*window\.location\.replace\(`\$\{signInHref\}\?notice=reset`\);/, "200 → a full load of the sign-in page with the notice");
  assert.match(code, /if \(outcome === "invalid_token"\) \{\s*heldToken = null;\s*setLinkValid\(false\);/, "invalid_token → the ONE invalid-link state");
  assert.match(code, /if \(check !== "ok"\) \{\s*setFieldError\(check\);\s*return;/, "too short / mismatch → a field error, no request");
  assert.doesNotMatch(code, /signIn\(|useRouter/, "no automatic sign-in, no client navigation");
  assert.match(src("components/password-reset/views.tsx"), /signInHref=\{SIGN_IN_PATH\.reception\(locale\)\}[\s\S]*forgotHref=\{FORGOT_PASSWORD_PATH\.reception\(locale\)\}/, "the sign-in page and the new-link page of the page's locale");
  for (const l of LOCALES) {
    const R = PR(l).reset;
    assert.equal(new Set([R.invalidLink, R.tooShort, R.mismatch, R.rateLimited, R.generic]).size, 5, `${l}: each state its own sentence`);
    assert.match(R.tooShort, /\{min\}/, `${l}: the minimum is a placeholder`);
    assert.ok(LOGIN(l).resetNotice && LOGIN(l).forgotLink, `${l}: the login notice and link`);
  }
  assert.equal(PR("fr").reset.invalidLink, "Ce lien n'est pas valide ou a expiré.");
  assert.equal(LOGIN("fr").resetNotice, "Votre mot de passe est changé. Connectez-vous.");
  console.log("  ✓ confirm: each answer mapped (bad / used / expired → one state), field checks first, 200 → sign-in ?notice=reset; 1 mutant caught");

  // ── 6. Rendered pages: locale, rtl, brand, noindex, no third party; parity ─
  const cases: [Record<string, string>, Locale][] = [
    [{ cookie: "NEXT_LOCALE=he" }, "he"],
    [{ cookie: "NEXT_LOCALE=en", "accept-language": "he" }, "en"],
    [{ "accept-language": "he-IL,he;q=0.9,en;q=0.8" }, "he"],
    [{ "accept-language": "de-DE,en;q=0.5" }, "en"],
    [{ cookie: "NEXT_LOCALE=xx" }, "fr"],
    [{}, "fr"],
  ];
  for (const [hdrs, want] of cases) {
    setRequestHeaders(hdrs);
    const out = await renderResetPage();
    assert.match(out, new RegExp(`<html lang="${want}" dir="${want === "he" ? "rtl" : "ltr"}"`), `${JSON.stringify(hdrs)} → ${want}`);
    assert.ok(out.includes(esc(PR(want).reset.title)) && out.includes(esc(PR(want).reset.newPasswordLabel)), `${want}: the reset form in ${want}`);
    assert.equal((out.match(/<input[^>]*type="password"/g) ?? []).length, 2, `${want}: new password + confirm`);
    assert.ok(out.includes(`minLength="${MIN_PASSWORD_LENGTH}"`), `${want}: the min from password-rules`);
    assert.ok(out.includes('aria-label="Tamara"') && !/תמרה/.test(out), `${want}: the Latin brand`);
    assert.doesNotMatch(out, /<(?:script|link|img|iframe)[^>]+(?:src|href)="(?:https?:)?\/\//i, `${want}: no third-party resource`);
  }
  // The route has NO locale segment: a server-side useTranslations() reads next-intl's request
  // config and falls back to fr (live bug: a he visitor got a French heading). The view must
  // translate with the locale + messages it is GIVEN, with no provider around it.
  {
    const { ResetPasswordView } = await import("../../components/password-reset/views");
    for (const l of LOCALES) {
      // The surrounding context says ANOTHER locale (what the request config falls back to);
      // the view's heading must still follow the locale it is given.
      const other = l === "fr" ? "en" : "fr";
      const bare = renderToStaticMarkup(
        h(AppRouterContext.Provider, { value: ROUTER }, h(NextIntlClientProvider, { locale: other, messages: messages(other), timeZone: "UTC" }, h(ResetPasswordView, { locale: l, path: "/x", messages: messages(l) }))),
      );
      assert.ok(bare.includes(esc(PR(l).reset.title)) && bare.includes(esc(PR(l).reset.lede)), `${l}: the heading + lede follow the given locale, not the ambient ${other}`);
    }
    const viewsSrc = readFileSync(path.join(process.cwd(), "components/password-reset/views.tsx"), "utf8");
    const resetView = viewsSrc.slice(viewsSrc.indexOf("export function ResetPasswordView"));
    assert.doesNotMatch(resetView, /useTranslations\(/, "ResetPasswordView never uses the request-config translator");
  }
  assert.equal(pickLocale("he", "en"), "he");
  const cookieBlind = (c: string, a: string | null) => pickLocale(undefined, a ?? c);
  assert.ok(await caught(() => assert.equal(cookieBlind("he", "en"), "he")), "mutant: a cookie-blind locale is caught");
  // Metadata: noindex, the title in the locale, the Latin brand.
  const layout = await import(`../../app/${RESET_SEG}/layout`);
  for (const l of LOCALES) {
    setRequestHeaders({ cookie: `NEXT_LOCALE=${l}` });
    const meta = await layout.generateMetadata();
    assert.deepEqual(meta.robots, { index: false, follow: false }, `${l}: noindex`);
    assert.equal(meta.title, PR(l).reset.metaTitle);
    assert.match(String(meta.title), /Tamara/, `${l}: the Latin brand in the title`);
  }
  // Parity: the same keys and placeholders in fr / en / he; he is Hebrew.
  const flat = (o: Record<string, unknown>, p = ""): Record<string, string> =>
    Object.fromEntries(Object.entries(o).flatMap(([k, v]) => (typeof v === "object" && v ? Object.entries(flat(v as Record<string, unknown>, `${p}${k}.`)) : [[`${p}${k}`, String(v)]])));
  const keys = (l: string): Record<string, string> => ({ ...flat(PR(l), "PasswordReset."), "Login.forgotLink": LOGIN(l).forgotLink, "Login.resetNotice": LOGIN(l).resetNotice });
  const fr = keys("fr");
  for (const l of ["en", "he"]) {
    const k = keys(l);
    assert.deepEqual(Object.keys(k).sort(), Object.keys(fr).sort(), `${l}: the same keys as fr`);
    for (const [key, v] of Object.entries(k)) {
      assert.ok(v.trim(), `${l} ${key}: not empty`);
      assert.deepEqual(v.match(/\{\w+\}/g) ?? [], fr[key].match(/\{\w+\}/g) ?? [], `${l} ${key}: the same placeholders`);
      if (l === "he" && !key.endsWith("metaTitle")) assert.match(v, /[֐-׿]/, `he ${key}: Hebrew`);
    }
  }
  assert.doesNotMatch(JSON.stringify(keys("he")), /תמרה/, "he: Tamara in Latin");
  console.log("  ✓ pages: cookie / Accept-Language locale, he rtl, Latin brand, noindex, no third party; fr / en / he parity; 1 mutant caught");

  console.log("reception-password-reset: all assertions passed");
}

// ── rendering ────────────────────────────────────────────────────────────────
async function renderResetPage(): Promise<string> {
  const { default: Layout } = await import(`../../app/${RESET_SEG}/layout`);
  const { default: Page } = await import(`../../app/${RESET_SEG}/page`);
  const tree = await Layout({ children: await Page() });
  return renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, tree));
}

async function renderForgotPage(locale: Locale): Promise<string> {
  const { ForgotPasswordView } = await import("../../components/password-reset/views");
  return renderToStaticMarkup(
    h(
      AppRouterContext.Provider,
      { value: ROUTER },
      h(NextIntlClientProvider, { locale, messages: messages(locale), timeZone: "UTC" }, h(ForgotPasswordView, { locale, minutes: RESET_TOKEN_TTL_MINUTES })),
    ),
  );
}

// ── the proxy ────────────────────────────────────────────────────────────────
const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";

async function proxyChecks() {
  const saved = { SITE_HOSTS: process.env.SITE_HOSTS, SITES_LIVE: process.env.SITES_LIVE, SITE_PROXY_SECRET: process.env.SITE_PROXY_SECRET };
  delete process.env.SITE_PROXY_SECRET;
  const { NextRequest } = await import("next/server");
  const { getRedirectUrl, isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  const call = (p: string, host: string) => proxy(new NextRequest(`http://localhost:8080${p}`, { headers: { host, "accept-language": "he" } }));

  /** Rule 3: served AS IS (no redirect, no rewrite, the app answers 200), with the reset headers. */
  const assertServedWithHeaders = (res: Response, what: string) => {
    assert.equal(getRedirectUrl(res as never), null, `${what}: no redirect`);
    assert.equal(res.headers.get("location"), null, `${what}: no Location`);
    assert.ok(!isRewrite(res as never), `${what}: no rewrite`);
    assert.equal(res.headers.get("x-middleware-next"), "1", `${what}: passed through to the page`);
    assert.equal(res.status, 200, `${what}: 200`);
    assert.equal(res.headers.get("referrer-policy"), "no-referrer", `${what}: Referrer-Policy`);
    assert.equal(res.headers.get("content-security-policy"), RESET_PAGE_CSP, `${what}: the reset CSP`);
    assert.equal(res.headers.get("cache-control"), "no-store", `${what}: no-store`);
  };
  try {
    process.env.SITE_HOSTS = HOSTS;
    process.env.SITES_LIVE = "leads";
    for (const host of ["aitamara.example.com", "www.aitamara.example.com", "leads.aitamara.example.com"]) {
      const res = await call(RESET_PASSWORD_PATH.reception, host);
      // www is the reception site's second host: its own rule sends it to the first (308, path kept).
      if (host.startsWith("www.")) {
        assert.equal(new URL(getRedirectUrl(res as never)!).pathname, RESET_PASSWORD_PATH.reception, "www → the apex, the same path (the fragment rides along)");
        assert.equal(res.headers.get("referrer-policy"), "no-referrer");
        continue;
      }
      assertServedWithHeaders(res, host);
    }
    // Mutants: a page redirected to a locale (vox's unprefixed form is), and a page without the headers.
    process.env.SITES_LIVE = "vox,leads";
    assert.ok(await caught(async () => assertServedWithHeaders(await call(RESET_PASSWORD_PATH.reception, "vox.aitamara.example.com"), "vox")), "mutant: a redirect is caught");
    assert.ok(await caught(async () => assertServedWithHeaders(await call("/dashboard", "aitamara.example.com"), "dashboard")), "mutant: missing headers are caught");
    // SITE_HOSTS unset (today's reception): the same.
    delete process.env.SITE_HOSTS;
    delete process.env.SITES_LIVE;
    assertServedWithHeaders(await call(RESET_PASSWORD_PATH.reception, "aitamara.example.com"), "SITE_HOSTS unset");
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  console.log("  ✓ proxy: the reset page is served as is (200, no redirect, no rewrite) with no-referrer + reset CSP + no-store, reception and leads; 2 mutants caught");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

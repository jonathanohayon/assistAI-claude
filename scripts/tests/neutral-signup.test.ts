// Neutral sign-up (VP): sign-up never reveals whether an address has an
// account, and the password is chosen AFTER the code (VP, 04/12). The
// front-end half:
//   1. sign-up for a NEW and an EXISTING address (password or Google), with
//      mock deps: the same redirect, to the check-inbox page, and nobody is
//      signed in; the sign-up sends the e-mail ONLY (no password);
//      reception (lib/auth/email-signup-action.ts) and vox (auth-core.ts);
//   2. no password field on any sign-up page (reception fr / en / he, vox
//      fr / en); the Google button + its static line only where the site can
//      run Google (siteAuthAvailable: reception yes, vox / leads per host);
//   3. the check-inbox page always links « Se connecter » and « Mot de passe
//      oublié ? » on the site's OWN paths, renders WITHOUT a session,
//      pre-fills ?email=, and its code field is lib/verify-code.ts CODE_LENGTH;
//   4. the code step: every failure → ONE outcome; 200 → the step-2 token;
//      the body is exactly { email, code };
//   5. the token `setup` stays in MEMORY: not in the URL (history), the DOM,
//      local / session storage, a cookie or the console;
//   6. step 2: the body is exactly { setup, password, timeZone } (F4: the browser's zone); mismatch / too short
//      caught before any request; invalid_setup → back to the code step (the
//      token dropped); 429 / 5xx → a calm retry; success → the SERVER's `next`;
//      the step-2 screens (reception fr / en / he, vox fr / en);
//   7. no session before the password: the code path sets no cookie and signs
//      nobody in; no client file can call signIn;
//   8. resend: every answer → the ONE neutral sentence, a 429 → a calm line;
//   9. no "exists" copy, no old password-at-sign-up copy;
//  10. vox sign-up is still refused (the signup_unavailable guard);
//  11. each rule is shown to fail on a mutant.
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
import { CheckInbox } from "../../app/[locale]/verify-email/verify-form";
import { SignupContent } from "../../app/[locale]/signup/signup-content";
import { voxSignUp, type VoxSignUpDeps } from "../../app/vox-site/[locale]/auth-core";
import { renderSignUpPage, renderVerifyPage, type VoxAuthPageDeps } from "../../app/vox-site/[locale]/auth-render";
import { SIGNUP_UNAVAILABLE } from "../../components/vox/auth-state";
import { voxMessages, VOX_MESSAGES } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { voxHref } from "../../components/vox/routes";
import { VerifyEmailForm } from "../../components/vox/VerifyEmailForm";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import {
  checkInboxLinks,
  checkInboxPageProps,
  checkInboxPath,
  emailFromQuery,
  signupLandsOnInbox,
} from "../../lib/auth/check-inbox";
import { emailSignupAction, type EmailSignupActionDeps } from "../../lib/auth/email-signup-action";
import { MIN_PASSWORD_LENGTH } from "../../lib/auth/password-rules";
import { SIGN_IN_PATH } from "../../lib/auth/sign-in-path";
import { siteAuthAvailable } from "../../lib/auth/site-auth";
import { SETUP_TTL_MINUTES } from "../../lib/auth/signup-setup";
import {
  browserTimeZone,
  RESEND_CODE_PATH,
  resendSignupCode,
  safeNext,
  SET_PASSWORD_PATH,
  VERIFY_CODE_PATH,
  verifySignupCode,
  type CodeFetch,
} from "../../lib/auth/signup-code-client";
import { createSignupFlow, type SignupFlow, type SignupFlowDeps } from "../../lib/auth/signup-flow";
import { RESET_PASSWORD_PATH } from "../../lib/password-reset/policy";
import { forgotPasswordPath } from "../../lib/auth/sign-in-path";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { signupNextPath } from "../../lib/verification-limits/set-password";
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
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));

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

// What the BE may answer for each kind of address. All of them must look the same.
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

/**
 * Rule 1 (reception): every outcome → the same redirect, no other dependency
 * touched, and the sign-up gets the e-mail only (no password key, even when
 * a stray "password" field is posted). Returns the problems.
 */
async function receptionNeutral(action: ReceptionAction): Promise<string[]> {
  const problems: string[] = [];
  for (const locale of RECEPTION_LOCALES) {
    const seen = new Map<string, string>();
    for (const [name, outcome] of CASES) {
      const touched: string[] = [];
      const inputs: Record<string, unknown>[] = [];
      // A Proxy: any dependency besides signup / redirect (a sign-in, a
      // cookie write) is recorded and fails the rule.
      const deps = new Proxy(
        {
          signup: async (input: Record<string, unknown>) => (inputs.push(input), outcome),
          redirect: (u: string) => {
            throw new Redirected(u);
          },
        } as unknown as EmailSignupActionDeps,
        {
          get(t, k) {
            if (k !== "signup" && k !== "redirect") touched.push(String(k));
            return (t as unknown as Record<string | symbol, unknown>)[k];
          },
        },
      );
      const fd = new FormData();
      fd.set("email", " New@Example.test ");
      fd.set("password", "stray-mock-password");
      fd.set("door", "connect");
      seen.set(name, await settle(action(fd, { locale, ip: "203.0.113.7" }, deps)));
      if (touched.length) problems.push(`${locale} ${name}: touched ${touched.join(",")}`);
      const keys = JSON.stringify(Object.keys(inputs[0] ?? {}).sort());
      if (keys !== '["door","email","ip","locale"]') problems.push(`${locale} ${name}: sign-up input ${keys}`);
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
      const inputs: Record<string, unknown>[] = [];
      const deps = new Proxy(
        {
          site: async () => "vox",
          signup: async (input: Record<string, unknown>) => (inputs.push(input), outcome),
          ip: async () => "203.0.113.8",
          redirect: (u: string) => {
            throw new Redirected(u);
          },
        } as unknown as VoxSignUpDeps,
        {
          get(t, k) {
            if (!["site", "signup", "ip", "redirect"].includes(String(k))) touched.push(String(k));
            return (t as unknown as Record<string | symbol, unknown>)[k];
          },
        },
      );
      const fd = new FormData();
      fd.set("email", "New@Example.test");
      fd.set("password", "stray-mock-password");
      seen.set(name, await settle(action(l, fd, deps)));
      if (touched.length) problems.push(`${l} ${name}: touched ${touched.join(",")}`);
      const keys = JSON.stringify(Object.keys(inputs[0] ?? {}).sort());
      if (keys !== '["email","ip","locale"]') problems.push(`${l} ${name}: sign-up input ${keys}`);
    }
    if (new Set(seen.values()).size !== 1) problems.push(`${l}: redirects differ ${JSON.stringify([...seen])}`);
    const want = `/${l}/verification?email=new%40example.test`;
    if (seen.get("new") !== want) problems.push(`${l}: new → ${seen.get("new")}, want ${want}`);
  }
  return problems;
}

// ── fake fetch ────────────────────────────────────────────────────────────────
type Call = { url: string; method: string; body: unknown };
type Answer = { status: number; body?: unknown; raw?: string } | "offline";
function fakeFetch(answer: Answer | ((url: string) => Answer)) {
  const calls: Call[] = [];
  const fetch: CodeFetch = async (url, init) => {
    calls.push({ url, method: String(init?.method), body: JSON.parse(String(init?.body ?? "null")) });
    const a = typeof answer === "function" ? answer(url) : answer;
    if (a === "offline") throw new TypeError("offline");
    return new Response(a.raw ?? JSON.stringify(a.body ?? {}), { status: a.status, headers: { "Content-Type": "application/json" } });
  };
  return { fetch, calls };
}
const VERIFY_FAILURES: Answer[] = [
  { status: 400, body: { ok: false, error: "invalid_code" } },
  { status: 400, body: { ok: false, error: "expired" } },
  { status: 400, body: {} },
  { status: 500, body: {} },
  { status: 503, body: { ok: false, error: "signup_unavailable" } },
  { status: 200, body: { ok: false } },
  // A 200 without a token cannot reach step 2.
  { status: 200, body: { ok: true } },
  { status: 200, body: { ok: true, setup: "" } },
  { status: 200, body: { ok: true, setup: 42 } },
  { status: 200, raw: "not json" },
  { status: 404, raw: "<html>" },
  "offline",
];

async function verifyNeutral(verify: typeof verifySignupCode): Promise<string[]> {
  const problems: string[] = [];
  const outcomes = new Set<string>();
  for (const a of VERIFY_FAILURES) {
    const f = fakeFetch(a);
    outcomes.add(JSON.stringify(await verify("a@example.test", "123456", { fetch: f.fetch })));
    const c = f.calls[0];
    if (!c || c.url !== VERIFY_CODE_PATH || c.method !== "POST") problems.push(`verify call ${JSON.stringify(c)}`);
    else if (JSON.stringify(c.body) !== '{"email":"a@example.test","code":"123456"}') problems.push(`verify body ${JSON.stringify(c.body)}`);
  }
  if (outcomes.size !== 1 || !outcomes.has('{"kind":"invalid_code"}')) problems.push(`failures → ${JSON.stringify([...outcomes])}`);
  // A 429 is the ONE other answer: the limits run before the account lookup, so it is the same for any address.
  // It carries nothing else: calling a right code « not valid » would send the visitor for new codes that can't work either.
  const limited = await verify("a@example.test", "123456", { fetch: fakeFetch({ status: 429, body: { ok: false, error: "rate_limited", detail: "x" } }).fetch });
  if (JSON.stringify(limited) !== '{"kind":"rate_limited"}') problems.push(`429 → ${JSON.stringify(limited)}`);
  const ok = fakeFetch({ status: 200, body: { ok: true, setup: "mock-setup-1" } });
  const r = await verify("a@example.test", "123456", { fetch: ok.fetch });
  if (JSON.stringify(r) !== '{"kind":"ok","setup":"mock-setup-1"}') problems.push(`success → ${JSON.stringify(r)}`);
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

// ── a browser of spies (rule 5) ───────────────────────────────────────────────
// Every place a token could leak to in a browser: the URL (history, location),
// both storages, document.cookie, the console. Each write is recorded.
type Leak = { where: string; value: string };
function installSpyBrowser(): { leaks: Leak[]; restore(): void } {
  const leaks: Leak[] = [];
  const rec = (where: string) => (...args: unknown[]) => {
    leaks.push({ where, value: args.map((a) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a))).join(" ") });
  };
  const storage = (name: string) => ({
    setItem: rec(`${name}.setItem`),
    getItem: () => null,
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { window: g.window, document: g.document, localStorage: g.localStorage, sessionStorage: g.sessionStorage, history: g.history };
  const savedConsole = { ...console };
  const location = {
    href: "https://reception.example.test/fr/verify-email?email=a%40example.test",
    assign: rec("location.assign"),
    replace: rec("location.replace"),
  };
  const history = { pushState: rec("history.pushState"), replaceState: rec("history.replaceState") };
  const document = {};
  Object.defineProperty(document, "cookie", { get: () => "", set: rec("document.cookie") });
  const win = { location, history, localStorage: storage("localStorage"), sessionStorage: storage("sessionStorage"), document };
  Object.assign(g, { window: win, document, localStorage: win.localStorage, sessionStorage: win.sessionStorage, history });
  for (const k of ["log", "info", "warn", "error", "debug"] as const) (console as unknown as Record<string, unknown>)[k] = rec(`console.${k}`);
  return {
    leaks,
    restore() {
      Object.assign(console, savedConsole);
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete g[k];
        else g[k] = v;
      }
    },
  };
}

const SETUP = "mock-setup-7f3a9c";
const NEXT = "/mock-next/after-password-42";
const flowFetch = (setAnswer: Answer = { status: 200, body: { ok: true, next: NEXT } }) =>
  fakeFetch((url) => (url === VERIFY_CODE_PATH ? { status: 200, body: { ok: true, setup: SETUP } } : setAnswer));

/**
 * Rule 5: after a right code, the token is nowhere but in the flow's memory:
 * no URL write, no storage, no cookie, no console line, not on the flow object.
 * Then it reaches set-password's body and nothing else. Returns the problems.
 */
async function setupStaysInMemory(make: (deps: SignupFlowDeps) => SignupFlow): Promise<string[]> {
  const problems: string[] = [];
  const spy = installSpyBrowser();
  try {
    const f = flowFetch();
    const navigations: string[] = [];
    const flow = make({ fetch: f.fetch, navigate: (u) => navigations.push(u) });
    if ((await flow.submitCode("a@example.test", "123456")) !== "password") problems.push("a right code does not open step 2");
    for (const l of spy.leaks) if (l.value.includes(SETUP)) problems.push(`token written to ${l.where}`);
    // Nothing on the flow object exposes it (no property, no getter, no JSON).
    let exposed = "";
    try {
      exposed = JSON.stringify(flow) + Object.values(flow).map(String).join("");
    } catch {
      exposed = "";
    }
    if (exposed.includes(SETUP)) problems.push("token readable on the flow object");
    if ((await flow.submitPassword("mock-password-1", "mock-password-1")) !== "navigating") problems.push("step 2 does not succeed");
    const leaked = spy.leaks.filter((l) => l.value.includes(SETUP));
    if (leaked.length) problems.push(`token written to ${leaked.map((l) => l.where).join(",")}`);
    // The token's ONLY trip: set-password's body.
    const carrying = f.calls.filter((c) => JSON.stringify(c).includes(SETUP));
    if (carrying.length !== 1 || carrying[0].url !== SET_PASSWORD_PATH) problems.push(`token sent ${JSON.stringify(carrying)}`);
    if (navigations.some((u) => u.includes(SETUP))) problems.push("token in the destination URL");
  } finally {
    spy.restore();
  }
  return problems;
}

/** Rule 6: the step-2 contract of a flow. Returns the problems. */
async function passwordStepRules(make: (deps: SignupFlowDeps) => SignupFlow): Promise<string[]> {
  const problems: string[] = [];
  const PW = "mock-password-1";
  const start = async (setAnswer?: Answer) => {
    const f = flowFetch(setAnswer);
    const navigations: string[] = [];
    const flow = make({ fetch: f.fetch, navigate: (u) => navigations.push(u) });
    await flow.submitCode("a@example.test", "123456");
    const before = f.calls.length;
    return { flow, f, navigations, sent: () => f.calls.slice(before) };
  };
  // Success: body exactly { setup, password }, then the SERVER's next.
  {
    const s = await start();
    const r = await s.flow.submitPassword(PW, PW);
    const c = s.sent();
    if (r !== "navigating") problems.push(`success → ${r}`);
    if (c.length !== 1 || c[0].url !== SET_PASSWORD_PATH || c[0].method !== "POST") problems.push(`set-password call ${JSON.stringify(c)}`);
    else if (JSON.stringify(c[0].body) !== JSON.stringify({ setup: SETUP, password: PW, timeZone: browserTimeZone() })) problems.push(`set-password body ${JSON.stringify(c[0].body)}`);
    if (JSON.stringify(s.navigations) !== JSON.stringify([NEXT])) problems.push(`navigated to ${JSON.stringify(s.navigations)}, want the server's ${NEXT}`);
  }
  // Local checks: no request at all.
  for (const [pw, confirmation, want] of [
    [PW, `${PW}x`, "mismatch"],
    ["x".repeat(MIN_PASSWORD_LENGTH - 1), "x".repeat(MIN_PASSWORD_LENGTH - 1), "too_short"],
    ["", "", "too_short"],
  ] as const) {
    const s = await start();
    const r = await s.flow.submitPassword(pw, confirmation);
    if (r !== want) problems.push(`${JSON.stringify([pw.length, confirmation.length])} → ${r}, want ${want}`);
    if (s.sent().length) problems.push(`${want}: a request was sent before the check`);
  }
  // Exactly the minimum passes the local check.
  {
    const s = await start();
    const exact = "y".repeat(MIN_PASSWORD_LENGTH);
    if ((await s.flow.submitPassword(exact, exact)) !== "navigating") problems.push(`${MIN_PASSWORD_LENGTH} characters refused`);
  }
  // invalid_setup → back to the code step; the token is dropped (no second request).
  for (const a of [{ status: 400, body: { ok: false, error: "invalid_setup" } }, { status: 400, body: {} }] as const) {
    const s = await start(a);
    const r = await s.flow.submitPassword(PW, PW);
    if (r !== "setup_expired") problems.push(`${JSON.stringify(a.body)} → ${r}`);
    if ((await s.flow.submitPassword(PW, PW)) !== "setup_expired" || s.sent().length !== 1) problems.push("the expired token was sent again");
    if (s.navigations.length) problems.push("invalid_setup navigated");
  }
  // The server's too_short → the field error.
  {
    const s = await start({ status: 400, body: { ok: false, error: "too_short" } });
    if ((await s.flow.submitPassword(PW, PW)) !== "too_short") problems.push("server too_short not shown");
  }
  // 429 → « dans quelques minutes »; 5xx / offline → « plus tard »; both stay
  // on step 2 with the token kept (the retry sends it).
  for (const [a, want] of [
    [{ status: 429, body: { ok: false, error: "rate_limited" } }, "rate_limited"],
    [{ status: 500, body: {} }, "retry_later"],
    ["offline", "retry_later"],
  ] as const) {
    const s = await start(a);
    const r = await s.flow.submitPassword(PW, PW);
    if (r !== want) problems.push(`${JSON.stringify(a)} → ${r}, want ${want}`);
    await s.flow.submitPassword(PW, PW);
    if (s.sent().length !== 2 || (s.sent()[1].body as { setup?: string }).setup !== SETUP) problems.push(`${JSON.stringify(a)}: the retry lost the token`);
    if (s.navigations.length) problems.push(`${JSON.stringify(a)} navigated`);
  }
  // A wrong code holds no token: step 2 cannot be reached by force.
  {
    const f = fakeFetch({ status: 400, body: { ok: false, error: "invalid_code" } });
    const flow = make({ fetch: f.fetch, navigate: () => {} });
    if ((await flow.submitCode("a@example.test", "000000")) !== "invalid_code") problems.push("a wrong code opened step 2");
    if ((await flow.submitPassword(PW, PW)) !== "setup_expired" || f.calls.length !== 1) problems.push("a password was sent without a token");
    const limited = make({ fetch: fakeFetch({ status: 429, body: { ok: false, error: "rate_limited" } }).fetch, navigate: () => {} });
    if ((await limited.submitCode("a@example.test", "123456")) !== "rate_limited") problems.push("a 429 is called a wrong code");
  }
  return problems;
}

/**
 * The VP's UX condition (FE half): the visitor gets a code, reaches step 2,
 * CLOSES THE TAB, comes back with the SAME e-mail. A fresh page = a fresh
 * flow: sign-up again → the same check-inbox page (no "account exists"); a
 * new code → a NEW setup → step 2; set-password sends the NEW setup and works.
 * `make` builds the flow of one page view. Returns the problems.
 */
async function comeBackAfterClosingTheTab(make: (deps: SignupFlowDeps) => SignupFlow): Promise<string[]> {
  const problems: string[] = [];
  const OLD = "mock-setup-old-1111";
  const NEW_SETUP = "mock-setup-new-2222";
  let issued = OLD;
  const f = fakeFetch((url) =>
    url === VERIFY_CODE_PATH ? { status: 200, body: { ok: true, setup: issued } } : { status: 200, body: { ok: true, next: NEXT } },
  );
  const signUpOnce = async () => {
    const fd = new FormData();
    fd.set("email", "back@example.test");
    return settle(
      emailSignupAction(fd, { locale: "fr", ip: "203.0.113.20" }, {
        // The second sign-up finds the unverified account of the first: the BE's one answer.
        signup: async () => ({ ok: true, next: "check_inbox", email: "back@example.test" }),
        redirect: (u) => {
          throw new Redirected(u);
        },
      }),
    );
  };
  // Page view 1: sign-up, code, step 2… then the tab is closed (the flow is dropped).
  const first = await signUpOnce();
  const tab1 = make({ fetch: f.fetch, navigate: () => problems.push("tab 1 navigated") });
  if ((await tab1.submitCode("back@example.test", "111111")) !== "password") problems.push("tab 1: no step 2");
  // Page view 2: the same e-mail, a fresh page and flow, a new code.
  issued = NEW_SETUP;
  const again = await signUpOnce();
  if (again !== first || again !== "/fr/verify-email?email=back%40example.test") problems.push(`come back: sign-up → ${again} (first ${first})`);
  const navigations: string[] = [];
  const tab2 = make({ fetch: f.fetch, navigate: (u) => navigations.push(u) });
  if ((await tab2.submitCode("back@example.test", "222222")) !== "password") problems.push("tab 2: no step 2");
  const r = await tab2.submitPassword("mock-password-1", "mock-password-1");
  if (r !== "navigating" || JSON.stringify(navigations) !== JSON.stringify([NEXT])) problems.push(`tab 2: set-password → ${r} ${JSON.stringify(navigations)}`);
  const sets = f.calls.filter((c) => c.url === SET_PASSWORD_PATH);
  if (sets.length !== 1 || JSON.stringify(sets[0].body) !== JSON.stringify({ setup: NEW_SETUP, password: "mock-password-1", timeZone: browserTimeZone() })) {
    problems.push(`set-password bodies ${JSON.stringify(sets.map((c) => c.body))}: want the NEW setup only`);
  }
  if (f.calls.some((c) => JSON.stringify(c.body).includes(OLD) && c.url !== VERIFY_CODE_PATH)) problems.push("the old setup was reused");
  return problems;
}

/** Rule 2: the Google block of a sign-up page shows exactly when `google`. */
function googleBlockOk(html: string, google: boolean, button: string, hint: string): string[] {
  const has = [html.includes(esc(button)), html.includes(esc(hint))];
  return has.every((x) => x === google) ? [] : [`google=${google}: button ${has[0]}, hint ${has[1]}`];
}
const passwordInputs = (html: string) => html.match(/<input[^>]*type="password"[^>]*>|<input[^>]*name="password"[^>]*>/g) ?? [];

function voxPageDeps(google: boolean): VoxAuthPageDeps {
  return {
    userId: async () => null,
    signInAction: () => async (s) => s,
    signUpAction: () => async (s) => s,
    resetLinkMinutes: 30,
    googleOnThisSite: google,
  };
}

async function main() {
  // ── 1. New vs existing: the same redirect, nobody signed in, e-mail only ───
  assert.deepEqual(await receptionNeutral(emailSignupAction), [], "reception: neutral");
  assert.deepEqual(await voxNeutral(voxSignUp), [], "vox: neutral");
  for (const o of [NEW, EXISTING, GOOGLE, AFTER_BE]) assert.equal(signupLandsOnInbox(o), true, JSON.stringify(o));
  for (const e of ["invalid", "rate_limited", "site_closed", "signup_unavailable"]) {
    assert.equal(signupLandsOnInbox({ ok: false, error: e }), false, `${e}: looked nothing up, stays on the form`);
  }
  console.log("  ✓ 1. new / existing / Google: the same check-inbox redirect, nothing else touched; the sign-up gets { email } (+ locale, ip, door), never a password");

  // ── 2. Sign-up pages: one field; Google only where the site can run it ────
  for (const l of RECEPTION_LOCALES) {
    const S = messages(l).Signup;
    for (const google of [true, false]) {
      const html = renderReception(l, h(SignupContent, { error: undefined, door: "reception", googleOnThisSite: google, handleSignup: async () => {}, startGoogleSignup: async () => {} }));
      assert.deepEqual(passwordInputs(html), [], `${l}: no password field on the sign-up page`);
      const visible = (html.match(/<input\b[^>]*>/g) ?? []).filter((i) => !/type="hidden"/.test(i));
      assert.equal(visible.length, 1, `${l}: ONE visible field`);
      assert.match(visible[0], /name="email"/, `${l}: the one field is the e-mail`);
      assert.deepEqual(googleBlockOk(html, google, S.continueWithGoogle, S.googleHint), [], `${l}: Google block`);
      assert.equal(html.includes(esc(S.orDivider)), google, `${l}: the separator goes with Google`);
    }
  }
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth;
    for (const google of [true, false]) {
      const html = renderVox(l, (await renderSignUpPage(l, voxPageDeps(google))) as ReactElement);
      assert.deepEqual(passwordInputs(html), [], `vox ${l}: no password field on the sign-up page`);
      assert.equal((html.match(/<input\b[^>]*>/g) ?? []).filter((i) => !/type="hidden"/.test(i)).length, 1, `vox ${l}: ONE field`);
      assert.equal(html.includes(esc(A.signUp.googleHint)), google, `vox ${l}: the static Google line goes with the button`);
    }
  }
  // The server rule behind `googleOnThisSite` (the /login one): reception
  // always; vox and leads only per host (SITE_HOSTS, no AUTH_URL).
  const PER_HOST = { SITE_HOSTS: "reception=aitamara.example.test;vox=vox.aitamara.example.test;leads=leads.aitamara.example.test" };
  const PINNED = { ...PER_HOST, AUTH_URL: "https://aitamara.example.test" };
  assert.equal(siteAuthAvailable("reception", PINNED), true, "reception: Google always");
  for (const s of ["vox", "leads"] as const) {
    assert.equal(siteAuthAvailable(s, PINNED), false, `${s}: no Google while auth is pinned to reception`);
    assert.equal(siteAuthAvailable(s, PER_HOST), true, `${s}: Google per host`);
  }
  assert.match(read("app/[locale]/signup/page.tsx"), /const googleOnThisSite = siteAuthAvailable\(await currentSite\(\)\);/, "reception / leads sign-up page: the server rule");
  assert.match(read("app/[locale]/signup/page.tsx"), /googleOnThisSite=\{googleOnThisSite\}/, "…handed to the form");
  console.log("  ✓ 2. sign-up pages (reception fr/en/he, vox fr/en): the e-mail only, no password field; Google + its static line + separator only where siteAuthAvailable");

  // ── 3. The check-inbox pages: links, no session, pre-fill, code shape ──────
  const codeField = (html: string, digits: number) => {
    const input = /<input[^>]*name="code"[^>]*>/.exec(html)?.[0] ?? "";
    assert.ok(input, "a code field");
    // A pasted « 123 456 » must get in whole: no length limit (it cut the last digit), a pattern that lets spaces through.
    assert.ok(!/maxLength|minLength/i.test(input), `no length limit: ${input}`);
    const pattern = new RegExp(`^(?:${/pattern="([^"]*)"/.exec(input)?.[1]})$`, "v");
    const code = "1234567890".slice(0, digits);
    for (const good of [code, `${code.slice(0, 3)} ${code.slice(3)}`, ` ${code} `, [...code].join("\u00a0")]) assert.ok(pattern.test(good), `accepted: « ${good} »`);
    for (const bad of [code.slice(1), `${code}1`, `${code.slice(1)}a`, " "]) assert.ok(!pattern.test(bad), `refused: « ${bad} »`);
    assert.ok(/inputMode="numeric"/i.test(input) && /autoComplete="one-time-code"/i.test(input), `numeric one-time-code: ${input}`);
    assert.ok(input.includes('dir="ltr"'), "a code reads left to right (he too)");
  };
  setRequestHeaders({});
  for (const l of RECEPTION_LOCALES) {
    const V = messages(l).VerifyEmail;
    const page = async (email?: unknown) =>
      renderReception(l, (await VerifyEmailPage({ params: Promise.resolve({ locale: l }), searchParams: Promise.resolve({ email: email as string }) })) as ReactElement);
    const html = await page("new@example.test");
    assert.ok(html.includes(`href="${SIGN_IN_PATH.reception(l)}"`) && html.includes(esc(V.haveAccount)) && html.includes(esc(V.signInLink)), `${l}: « Se connecter » → ${SIGN_IN_PATH.reception(l)}`);
    // The REQUEST page (forgotPasswordPath), never the token page RESET_PASSWORD_PATH.
    assert.ok(html.includes(`href="${forgotPasswordPath("reception", l)}"`) && html.includes(esc(V.forgotLink)), `${l}: « Mot de passe oublié ? » → ${forgotPasswordPath("reception", l)}`);
    assert.ok(!html.includes(`href="${RESET_PASSWORD_PATH.reception}"`), `${l}: never the token page`);
    assert.ok(/<input[^>]*name="email"[^>]*value="new@example.test"/.test(html), `${l}: the address pre-filled (editable)`);
    assert.ok(!/<input[^>]*name="email"[^>]*readOnly/i.test(html), `${l}: the address stays editable`);
    codeField(html, CODE_LENGTH);
    assert.ok(html.includes(esc(V.resendButton)), `${l}: always the "new code" action`);
    assert.deepEqual(passwordInputs(html), [], `${l}: the code step asks no password`);
    assert.equal(html.match(/<h1\b/g)?.length, 1, `${l}: one h1`);
    for (const junk of [undefined, "", ["a@example.test", "b@example.test"], "x".repeat(300) + "@example.test"]) {
      assert.ok(/<input[^>]*name="email"[^>]*value=""/.test(await page(junk)), `${l}: ?email=${JSON.stringify(junk)?.slice(0, 20)} → empty field`);
    }
  }
  assert.deepEqual(checkInboxLinks("leads", "he"), { signIn: "/he/login", forgot: "/he/forgot-password" }, "leads uses reception's pages");
  assert.equal(checkInboxPath("leads", "en", "a@example.test"), "/en/verify-email?email=a%40example.test");
  for (const f of ["app/[locale]/verify-email/page.tsx", "app/[locale]/verify-email/verify-form.tsx"]) {
    assert.doesNotMatch(read(f), /@\/auth"|from "next-auth|\bauth\(\)|getServerSession|cookies\(\)/, `${f}: no session read`);
  }
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth.verify;
    const html = renderVox(l, (await renderVerifyPage(l, { email: "new@example.test" })) as ReactElement);
    assert.ok(html.includes(`href="${SIGN_IN_PATH.vox(l)}"`) && html.includes(esc(A.signInLink)) && html.includes(esc(A.haveAccount)), `${l}: « Se connecter » → ${SIGN_IN_PATH.vox(l)}`);
    assert.ok(html.includes(`href="${voxHref(l, "forgot")}"`) && html.includes(esc(A.forgot)), `${l}: « Mot de passe oublié ? » → ${voxHref(l, "forgot")}`);
    assert.ok(/<input[^>]*name="email"[^>]*value="new@example.test"/.test(html), `${l}: the address pre-filled`);
    codeField(html, CODE_LENGTH);
    assert.ok(html.includes(esc(A.resend)), `${l}: always the "new code" action`);
    assert.deepEqual(passwordInputs(html), [], `vox ${l}: the code step asks no password`);
    const bare = renderVox(l, (await renderVerifyPage(l, {})) as ReactElement);
    assert.ok(/<input[^>]*name="email"[^>]*value=""/.test(bare), `${l}: no ?email= → an empty field, no redirect`);
  }
  assert.equal(checkInboxPath("vox", "he", "a@example.test"), "/fr/verification?email=a%40example.test", "vox has no he: fr");
  const props = checkInboxPageProps("reception", "fr", "a@example.test");
  assert.equal(props.minPassword, MIN_PASSWORD_LENGTH, "the password minimum is lib/auth/password-rules.ts's");
  assert.equal(props.setupMinutes, SETUP_TTL_MINUTES, "the step-2 validity is lib/auth/signup-setup.ts's");
  console.log("  ✓ 3. check-inbox pages: both links on the site's own paths (fr/en/he, vox fr/en), no session, ?email= pre-filled, CODE_LENGTH field, no password yet");

  // ── 4. The code step: one outcome for every failure, the token on 200 ──────
  assert.deepEqual(await verifyNeutral(verifySignupCode), [], "verify: neutral");
  for (const l of RECEPTION_LOCALES) assert.ok(messages(l).VerifyEmail.errInvalidCode, `${l}: the one sentence`);
  for (const k of ["errVerifyRateLimited", "errFallback", "errBadLength"]) {
    for (const l of RECEPTION_LOCALES) assert.equal(messages(l).VerifyEmail[k], undefined, `${l}: VerifyEmail.${k} is gone (one sentence only)`);
  }
  for (const l of VOX_LOCALES) assert.equal((VOX_MESSAGES[l].Vox.auth.verify as Record<string, unknown>).errors, undefined, `vox ${l}: one sentence, no per-reason errors`);
  console.log("  ✓ 4. code step: every failure (400 / 5xx / bad body / 200 without a token / offline) → invalid_code; a 429 → rate_limited; 200 { ok, setup } → step 2; body exactly { email, code }");

  // ── 5. The token stays in memory ───────────────────────────────────────────
  assert.deepEqual(await setupStaysInMemory(createSignupFlow), [], "setup: memory only");
  // The step-2 screens render no token: they never receive one (it is in the flow).
  for (const l of RECEPTION_LOCALES) {
    const html = renderReception(l, h(CheckInbox, { ...checkInboxPageProps("reception", l, "a@example.test"), initialStep: "password" }));
    assert.ok(!html.includes(SETUP) && !/name="setup"/.test(html), `${l}: no token in the DOM`);
  }
  console.log("  ✓ 5. setup: never in history / location / localStorage / sessionStorage / document.cookie / console / the DOM / the flow object; its one trip is set-password's body");

  // ── 6. Step 2 ──────────────────────────────────────────────────────────────
  assert.deepEqual(await passwordStepRules(createSignupFlow), [], "step 2");
  for (const [raw, want] of [
    [NEXT, NEXT],
    ["/onboarding", "/onboarding"],
    ["/fr/compte/agents?x=1", "/fr/compte/agents?x=1"],
    ["//evil.example", "/"],
    ["https://evil.example/x", "/"],
    ["/\\evil.example", "/"],
    ["javascript:alert(1)", "/"],
    ["/a\nb", "/"],
    ["", "/"],
    [undefined, "/"],
    [42, "/"],
  ] as const) {
    assert.equal(safeNext(raw), want, `next ${JSON.stringify(raw)}`);
  }
  // The BE's real destinations (lib/verification-limits/set-password.ts signupNextPath) pass as they are.
  for (const site of ["reception", "leads", "vox"] as const) {
    for (const l of ["fr", "en", "he", null]) {
      const next = signupNextPath(site, l);
      assert.equal(safeNext(next), next, `${site} ${l}: ${next} kept`);
    }
  }
  assert.deepEqual(
    [signupNextPath("reception", "fr"), signupNextPath("leads", "he"), signupNextPath("vox", "en"), signupNextPath("vox", "he")],
    ["/onboarding", "/dashboard/sales", "/en/compte/agents", "/fr/compte/agents"],
  );
  // The screens. Reception fr / en / he (he renders under the root's dir="rtl").
  for (const l of RECEPTION_LOCALES) {
    const V = messages(l).VerifyEmail;
    const p = checkInboxPageProps("reception", l, "a@example.test");
    const html = renderReception(l, h(CheckInbox, { ...p, initialStep: "password" }));
    assert.ok(html.includes(`>${esc(V.passwordTitle)}</h1>`), `${l}: step 2's h1`);
    assert.equal(html.match(/<h1\b/g)?.length, 1, `${l}: one h1`);
    assert.ok(html.includes(esc(fill(V.passwordLede, { minutes: p.setupMinutes }))), `${l}: the validity line, ${p.setupMinutes} min`);
    assert.ok(html.includes(esc(fill(V.passwordHelp, { min: MIN_PASSWORD_LENGTH }))), `${l}: « ${MIN_PASSWORD_LENGTH} caractères au minimum. »`);
    const pw = passwordInputs(html);
    assert.equal(pw.length, 2, `${l}: the password and its confirmation`);
    assert.ok(pw.every((i) => /autoComplete="new-password"/.test(i)), `${l}: new-password`);
    assert.ok(/name="password"/.test(pw[0]) && /name="confirmation"/.test(pw[1]), `${l}: field names`);
    assert.ok(html.includes(esc(V.passwordSubmit)) && html.includes(`href="${SIGN_IN_PATH.reception(l)}"`), `${l}: submit + the sign-in link stay`);
    assert.ok(!/name="code"/.test(html), `${l}: the code field is gone on step 2`);
  }
  assert.equal(messages("fr").VerifyEmail.passwordTitle, "Choisissez votre mot de passe");
  assert.equal(messages("fr").VerifyEmail.passwordHelp, "{min} caractères au minimum.");
  assert.equal(messages("fr").VerifyEmail.setupExpired, "Le délai est dépassé. Demandez un nouveau code.");
  assert.equal(messages("fr").VerifyEmail.retryLater, "Réessayez plus tard.");
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth;
    const html = renderVox(l, h(VerifyEmailForm, { ...checkInboxPageProps("vox", l, "a@example.test"), digits: CODE_LENGTH, minPassword: MIN_PASSWORD_LENGTH, setupMinutes: 15, initialStep: "password" }));
    assert.ok(html.includes(esc(A.verify.passwordH2)) && html.includes(esc(fill(A.verify.passwordLede, { minutes: 15 }))), `vox ${l}: step 2's heading + validity`);
    assert.ok(html.includes(esc(fill(A.fields.passwordHelp, { min: MIN_PASSWORD_LENGTH }))), `vox ${l}: the minimum`);
    assert.equal(passwordInputs(html).length, 2, `vox ${l}: the password and its confirmation`);
    assert.ok(!html.includes(SETUP), `vox ${l}: no token`);
  }
  assert.equal(VOX_MESSAGES.fr.Vox.auth.verify.setupExpired, "Le délai est dépassé. Demandez un nouveau code.");
  // The forms map the flow's answers: setup_expired → the code step + the one sentence.
  for (const f of ["app/[locale]/verify-email/verify-form.tsx", "components/vox/VerifyEmailForm.tsx"]) {
    const s = read(f);
    assert.match(s, /r === "setup_expired"\) \{\s*setStep\("code"\);\s*set(Notice|Message)\(\{ tone: "error", key: "setupExpired" \}\)/, `${f}: invalid_setup → back to the code step`);
    assert.doesNotMatch(s, /window\.location\.assign\(["'`]/, `${f}: no hard-coded destination`);
  }
  console.log("  ✓ 6. step 2: body exactly { setup, password, timeZone }; mismatch / too short before any request; invalid_setup → code step (token dropped); 429/5xx → calm retry (token kept); success → the server's next (off-site next refused); screens fr/en/he + vox fr/en");

  // ── 7. No session before the password ──────────────────────────────────────
  {
    const spy = installSpyBrowser();
    try {
      const f = fakeFetch({ status: 200, body: { ok: true, setup: SETUP } });
      const navigations: string[] = [];
      const flow = createSignupFlow({ fetch: f.fetch, navigate: (u) => navigations.push(u) });
      await flow.submitCode("a@example.test", "123456");
      assert.deepEqual(f.calls.map((c) => c.url), [VERIFY_CODE_PATH], "the code step makes ONE call: verify-code (no sign-in endpoint)");
      assert.deepEqual(spy.leaks.filter((l) => l.where === "document.cookie"), [], "no cookie written by the page");
      assert.deepEqual(navigations, [], "no navigation (nothing to land on: not signed in)");
    } finally {
      spy.restore();
    }
    // No client file of the flow can sign in: none imports Auth.js or calls signIn.
    for (const file of ["lib/auth/signup-flow.ts", "lib/auth/signup-code-client.ts", "app/[locale]/verify-email/verify-form.tsx", "components/vox/VerifyEmailForm.tsx", "app/[locale]/signup/signup-content.tsx", "components/vox/SignUpForm.tsx"]) {
      const s = read(file).replace(/^\s*\/\/.*$/gm, "");
      assert.doesNotMatch(s, /next-auth|@\/auth"|\bsignIn\(|document\.cookie|\/api\/admin\/auth/, `${file}: no sign-in, no cookie`);
    }
    // The server seams sign nobody in either (rule 1's Proxy: only signup + redirect).
    assert.doesNotMatch(read("app/[locale]/signup/page.tsx"), /signIn\("credentials"/, "reception sign-up: no credentials sign-in");
    const core = read("app/vox-site/[locale]/auth-core.ts");
    assert.doesNotMatch(core.slice(core.indexOf("export async function voxSignUp")), /deps\.signIn\(/, "vox sign-up: no sign-in");
  }
  console.log("  ✓ 7. no session before the password: the code step calls verify-code only, writes no cookie; no client file signs in; the sign-up seams neither");

  // ── 8. Resend: the neutral sentence, a calm 429 ────────────────────────────
  assert.deepEqual(await resendNeutral(resendSignupCode), [], "resend: neutral");
  const VP_SENTENCE = "Si un compte attend une vérification, un nouveau code arrive par e-mail. Un seul code par minute : attendez un peu avant d'en redemander un.";
  assert.equal(messages("fr").VerifyEmail.resendNeutral, VP_SENTENCE);
  assert.equal(VOX_MESSAGES.fr.Vox.auth.verify.resent, VP_SENTENCE);
  for (const l of RECEPTION_LOCALES) assert.ok(messages(l).VerifyEmail.resendNeutral && messages(l).VerifyEmail.resendRateLimited, `${l}: resend sentences`);
  console.log("  ✓ 8. resend: every answer → the neutral sentence, 429 → calm; body { email } only");

  // ── 9. No "exists" copy; no password-at-sign-up copy ───────────────────────
  for (const l of RECEPTION_LOCALES) {
    const S = messages(l).Signup;
    for (const k of ["errExists", "errExistsGoogle", "passwordLabel", "passwordHint"]) assert.equal(S[k], undefined, `${l}: Signup.${k} gone`);
    assert.doesNotMatch(S.errInvalid, /\d|mot de passe|password|סיסמה/i, `${l}: Signup.errInvalid names the e-mail only`);
    for (const error of ["exists", "exists_google"]) {
      const html = renderReception(l, h(SignupContent, { error, door: "reception", googleOnThisSite: true, handleSignup: async () => {}, startGoogleSignup: async () => {} }));
      assert.doesNotMatch(html, /role="alert"/, `${l} /signup?error=${error}: nothing rendered`);
    }
  }
  for (const l of VOX_LOCALES) {
    const E = VOX_MESSAGES[l].Vox.auth.signUp.errors as Record<string, unknown>;
    assert.equal(E.exists, undefined, `vox ${l}: signUp.errors.exists gone`);
    assert.equal(E.exists_google, undefined, `vox ${l}: signUp.errors.exists_google gone`);
    assert.doesNotMatch(String(E.invalid), /\{min\}|mot de passe|password/i, `vox ${l}: signUp.errors.invalid names the e-mail only`);
  }
  for (const f of ["app/[locale]/signup/signup-content.tsx", "components/vox/SignUpForm.tsx"]) {
    assert.doesNotMatch(read(f), /passwordLabel|passwordHint|MIN_PASSWORD_LENGTH|vx-signup-password|new-password/, `${f}: no password copy or rule left`);
  }
  const EXISTS_WORDS = /existe déjà|already exists|already registered|déjà inscrit|כבר קיים|linked to a Google|liée à un compte Google/i;
  for (const l of RECEPTION_LOCALES) {
    for (const ns of ["Signup", "VerifyEmail"]) assert.doesNotMatch(JSON.stringify(messages(l)[ns]), EXISTS_WORDS, `${l} ${ns}`);
  }
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth;
    assert.doesNotMatch(JSON.stringify([A.signUp, A.verify]), EXISTS_WORDS, `vox ${l} sign-up / verify`);
  }
  console.log("  ✓ 9. no exists / exists_google key or sentence; no password copy at sign-up (keys, rule, field)");

  // ── 10. Vox sign-up is still refused (stage 2) ─────────────────────────────
  {
    for (const k of ["EMAIL_FROM_VOX", "SITES_LIVE"]) delete process.env[k];
    const se = await import("../../lib/site-email");
    se.siteEmailDeps.alert = async () => true;
    se.siteEmailDeps.log = () => {};
    const { signupWithEmail } = await import("../../lib/verification-limits/signup");
    let provisioned = 0;
    const outcome = await signupWithEmail(
      { email: "new@example.test", locale: "fr", ip: "203.0.113.9" },
      {
        consume: async () => ({ ok: true }) as never,
        site: async () => "vox",
        findUser: async () => null,
        provision: async () => (provisioned++, { id: "u" }),
        createCode: async () => ({ ok: false }),
        send: async () => ({ ok: true }),
        sendOwnerNotice: async () => ({ ok: true }),
        log: async () => {},
        defer: () => false,
      },
    );
    assert.deepEqual(outcome, { ok: false, error: "signup_unavailable" }, "vox without its sender: refused");
    assert.equal(provisioned, 0, "no account");
    const closed: SignupOutcome = { ok: false, error: "signup_unavailable" };
    const redirects: string[] = [];
    const state = await voxSignUp("fr", (() => {
      const f = new FormData();
      f.set("email", "new@example.test");
      return f;
    })(), {
      site: async () => "vox",
      signup: async () => closed,
      ip: async () => "203.0.113.9",
      redirect: ((u: string) => {
        redirects.push(u);
        throw new Redirected(u);
      }) as never,
    });
    assert.deepEqual(state, { error: SIGNUP_UNAVAILABLE, email: "new@example.test" }, "the form shows the calm closed line");
    assert.deepEqual(redirects, [], "no check-inbox page while sign-ups are closed");
  }
  console.log("  ✓ 10. vox sign-up still refused (signup_unavailable): no account, no redirect");

  // ── 10b. The tab closed between the code and the password, then back ───────
  assert.deepEqual(await comeBackAfterClosingTheTab(createSignupFlow), [], "come back with the same e-mail");
  {
    // No "account exists" copy anywhere on that path: the sign-up form, the
    // code page, step 2 (reception fr / en / he, vox fr / en).
    const EXISTS = /existe déjà|already exists|already registered|already have an account with|déjà inscrit|כבר קיים|compte existant/i;
    for (const l of RECEPTION_LOCALES) {
      const p = checkInboxPageProps("reception", l, "back@example.test");
      const path = [
        renderReception(l, h(SignupContent, { error: undefined, door: "reception", googleOnThisSite: true, handleSignup: async () => {}, startGoogleSignup: async () => {} })),
        renderReception(l, h(CheckInbox, p)),
        renderReception(l, h(CheckInbox, { ...p, initialStep: "password" })),
        JSON.stringify([messages(l).Signup, messages(l).VerifyEmail]),
      ];
      for (const html of path) assert.doesNotMatch(html, EXISTS, `${l}: no "account exists" on the way back`);
    }
    for (const l of VOX_LOCALES) {
      const A = VOX_MESSAGES[l].Vox.auth;
      const form = (initialStep: "code" | "password") =>
        renderVox(l, h(VerifyEmailForm, { ...checkInboxPageProps("vox", l, "back@example.test"), digits: CODE_LENGTH, minPassword: MIN_PASSWORD_LENGTH, setupMinutes: 15, initialStep }));
      for (const html of [form("code"), form("password"), JSON.stringify([A.signUp, A.verify])]) assert.doesNotMatch(html, EXISTS, `vox ${l}: no "account exists"`);
    }
    assert.equal(messages("he").VerifyEmail.retrySoon, "נסו שוב בעוד כמה דקות.");
    assert.equal(messages("fr").VerifyEmail.retrySoon, "Réessayez dans quelques minutes.");
    assert.equal(VOX_MESSAGES.en.Vox.auth.verify.retrySoon, "Try again in a few minutes.");
  }
  console.log("  ✓ 10b. tab closed after the code, back with the same e-mail: same check-inbox page, a NEW setup, set-password with it; no 'account exists' copy on the path");

  // ── 11. Mutants ────────────────────────────────────────────────────────────
  // (0) a flow that keeps the stale setup across a "reload" (module-level memory).
  {
    let stale: string | null = null;
    const staleFlow = (deps: SignupFlowDeps): SignupFlow =>
      createSignupFlow({
        ...deps,
        fetch: async (u, i) => {
          if (u === VERIFY_CODE_PATH) {
            const res = await deps.fetch(u, i);
            const b = (await res.clone().json()) as { setup?: string };
            stale ??= b.setup ?? null;
            return res;
          }
          const body = JSON.parse(String(i?.body)) as { setup: string; password: string };
          return deps.fetch(u, { ...i, body: JSON.stringify({ ...body, setup: stale ?? body.setup }) });
        },
      });
    assert.notDeepEqual(await comeBackAfterClosingTheTab(staleFlow), [], "mutant: a stale setup kept across a reload is caught");
  }
  // (0') a 429 treated like a 5xx (the wrong sentence).
  {
    const flat = (deps: SignupFlowDeps): SignupFlow => {
      const inner = createSignupFlow(deps);
      return { ...inner, submitPassword: async (p, c) => ((r) => (r === "rate_limited" ? "retry_later" : r))(await inner.submitPassword(p, c)) };
    };
    assert.notDeepEqual(await passwordStepRules(flat), [], "mutant: a 429 read as « plus tard » is caught");
  }
  // (a) the old action: sends the password, signs the new account in, bounces "exists".
  const oldReception: ReceptionAction = async (fd, ctx, deps) => {
    const o = await (deps.signup as (i: unknown) => Promise<SignupOutcome>)({ email: fd.get("email"), password: fd.get("password"), locale: ctx.locale, ip: ctx.ip, door: "reception" });
    if (!o.ok) return deps.redirect(`/${ctx.locale}/signup?error=${o.error}`);
    await (deps as unknown as { signIn: (e: string, p: string) => Promise<void> }).signIn?.(o.email, "x");
    return deps.redirect("/verify-email");
  };
  assert.notDeepEqual(await receptionNeutral(oldReception), [], "mutant: the old reception action is caught");
  // (a') a neutral action that still forwards the password.
  const pwReception: ReceptionAction = (fd, ctx, deps) =>
    emailSignupAction(fd, ctx, { ...deps, signup: (i) => deps.signup({ ...i, password: fd.get("password") } as typeof i) });
  assert.notDeepEqual(await receptionNeutral(pwReception), [], "mutant: a password in the sign-up input is caught");
  // (b) a vox action that names the existing account's case.
  const leakyVox: VoxAction = async (l, fd, deps) => {
    const o = await deps.signup({ email: fd.get("email"), locale: String(l), ip: "x" });
    if (!o.ok) return { error: "generic", email: "x" };
    return deps.redirect(checkInboxPath("vox", String(l), "new@example.test"));
  };
  assert.notDeepEqual(await voxNeutral(leakyVox), [], "mutant: a vox action that stays on the form for 'exists' is caught");
  // (c) a verify client with a per-reason answer (an oracle).
  const leakyVerify: typeof verifySignupCode = async (e, c, d) => {
    const res = await d.fetch(VERIFY_CODE_PATH, { method: "POST", body: JSON.stringify({ email: e, code: c }) }).catch(() => null);
    if (!res) return { kind: "invalid_code" };
    if (res.status === 503) return { kind: "unavailable" } as unknown as { kind: "invalid_code" };
    return verifySignupCode(e, c, { fetch: async () => res });
  };
  assert.notDeepEqual(await verifyNeutral(leakyVerify), [], "mutant: a 503-specific verify answer is caught");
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
  // (f) flows that leak the token: storage, the URL, the console.
  const leakingFlow = (leak: (setup: string) => void) => (deps: SignupFlowDeps): SignupFlow => {
    const inner = createSignupFlow({
      ...deps,
      fetch: async (u, i) => {
        const res = await deps.fetch(u, i);
        if (u === VERIFY_CODE_PATH) {
          const b = (await res.clone().json()) as { setup?: string };
          if (b.setup) leak(b.setup);
        }
        return res;
      },
    });
    return inner;
  };
  const g = globalThis as unknown as { sessionStorage: Storage; localStorage: Storage; history: History };
  for (const [name, leak] of [
    ["sessionStorage", (s: string) => g.sessionStorage.setItem("signup_setup", s)],
    ["localStorage", (s: string) => g.localStorage.setItem("signup_setup", s)],
    ["the URL", (s: string) => g.history.replaceState(null, "", `?setup=${s}`)],
    ["the console", (s: string) => console.debug("setup", s)],
  ] as const) {
    assert.notDeepEqual(await setupStaysInMemory(leakingFlow(leak)), [], `mutant: a token in ${name} is caught`);
  }
  // (g) a flow exposing the token as a property.
  const exposingFlow = (deps: SignupFlowDeps): SignupFlow => {
    const inner = createSignupFlow(deps);
    const out = { ...inner, setup: "" };
    out.submitCode = async (e, c) => {
      const r = await inner.submitCode(e, c);
      out.setup = SETUP;
      return r;
    };
    return out;
  };
  assert.notDeepEqual(await setupStaysInMemory(exposingFlow), [], "mutant: a token on the flow object is caught");
  // (h) step-2 mutants: a hard-coded destination, no local check, the token kept after invalid_setup, an extra body key.
  const hardCodedNext = (deps: SignupFlowDeps) => createSignupFlow({ ...deps, navigate: () => deps.navigate("/onboarding") });
  assert.notDeepEqual(await passwordStepRules(hardCodedNext), [], "mutant: a hard-coded destination is caught (the mock next)");
  const noLocalCheck = (deps: SignupFlowDeps): SignupFlow => {
    const inner = createSignupFlow(deps);
    return { ...inner, submitPassword: (p) => inner.submitPassword(p.padEnd(MIN_PASSWORD_LENGTH, "z"), p.padEnd(MIN_PASSWORD_LENGTH, "z")) };
  };
  assert.notDeepEqual(await passwordStepRules(noLocalCheck), [], "mutant: no check before the request is caught");
  const keepsExpired = (deps: SignupFlowDeps): SignupFlow => {
    let last = "";
    const inner = createSignupFlow({
      ...deps,
      fetch: async (u, i) => {
        if (u === VERIFY_CODE_PATH) last = String(i?.body);
        return deps.fetch(u, i);
      },
    });
    return {
      ...inner,
      submitPassword: async (p, c) => {
        const r = await inner.submitPassword(p, c);
        // re-arms the token after an invalid_setup by verifying again silently
        if (r === "setup_expired" && last) await inner.submitCode("a@example.test", "123456");
        return r;
      },
    };
  };
  assert.notDeepEqual(await passwordStepRules(keepsExpired), [], "mutant: an expired token kept is caught");
  const extraKey = (deps: SignupFlowDeps) =>
    createSignupFlow({ ...deps, fetch: (u, i) => deps.fetch(u, u === SET_PASSWORD_PATH ? { ...i, body: String(i?.body).replace(/^\{/, '{"email":"a@example.test",') } : i) });
  assert.notDeepEqual(await passwordStepRules(extraKey), [], "mutant: a set-password body other than { setup, password, timeZone } is caught");
  // (i) a sign-up form that ignores googleOnThisSite.
  {
    const S = messages("fr").Signup;
    const always = renderReception("fr", h(SignupContent, { error: undefined, door: "reception", googleOnThisSite: true, handleSignup: async () => {}, startGoogleSignup: async () => {} }));
    assert.notDeepEqual(googleBlockOk(always, false, S.continueWithGoogle, S.googleHint), [], "mutant: Google shown where the site cannot run it is caught");
    assert.notDeepEqual(passwordInputs('<input name="password" type="password">'), [], "mutant: a password field is caught");
  }
  // (j) a hard-coded code length.
  {
    const wrong = (CODE_LENGTH as number) === 4 ? 6 : 4;
    const field = `<input name="code" maxLength="${wrong}" minLength="${wrong}" pattern="[0-9]{${wrong}}" inputMode="numeric" autoComplete="one-time-code" dir="ltr">`;
    assert.throws(() => codeField(field, CODE_LENGTH), "mutant: a code length that is not CODE_LENGTH is caught");
  }
  assert.notEqual(checkInboxLinks("vox", "fr").signIn, SIGN_IN_PATH.reception("fr"), "mutant guard: vox never links reception's sign-in");
  assert.equal(emailFromQuery(["a@example.test"]), "", "an array is never a pre-fill");
  console.log("  ✓ 11. mutants: old action, password forwarded, leaky vox, per-reason verify, site in body, leaky resend, token in storage / URL / console / on the flow, hard-coded next, no local check, expired token kept, extra body key, Google always, password field, hard-coded length — each caught");

  console.log("neutral-signup: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

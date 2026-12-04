// The sign-up pages' copy (VP):
//   1. vox /<fr|en>/verification: the page header follows the step.
//      Code step (server HTML, no JS, and the client form's first render):
//      « Vérifiez votre boîte mail » + the code lede + the code's validity
//      hint. Password step (the client form driven past a right code, the
//      verify request mocked to answer a setup): « Choisissez votre mot de
//      passe » as the page's ONE heading, the lede from SETUP_TTL_MINUTES
//      (lib/auth/signup-setup-policy.ts), no code hint; the kicker stays.
//   2. reception fr: ONE spelling, « e-mail », on the sign-up, login and
//      forgotten-password pages (no « Email » / « EMAIL » / « email » in the
//      rendered text); en / he unchanged.
//   3. reception's public pages fr / en / he (home with pricing + FAQ,
//      sales, connect, agent help, sign-up, login, forgot): the landing's
//      sign-up line is today's (address, code, password; no plan), no
//      4-digit code / verification link, and fr says « e-mail » only.
// Each rule is shown to fail on a mutant. Mock data only.
// Run with:  npx tsx scripts/tests/signup-step3-copy.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, Fragment, isValidElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { setRequestHeaders } from "./lib/site-render-harness";

// "react" as components/vox/VerifyEmailForm.tsx sees it: the hook driver.
// "@/auth" (NextAuth + the DB adapter): the login test's fake, nobody signed in.
const DRIVER = join(__dirname, "lib", "react-hook-driver.ts");
const FAKE_AUTH = join(__dirname, "lib", "login-fake-auth.ts");
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const parent = rest[0] as { filename?: string } | undefined;
  if (req === "react" && parent?.filename?.endsWith(join("components", "vox", "VerifyEmailForm.tsx"))) return DRIVER;
  if (req === "@/auth") return FAKE_AUTH;
  return resolveNext.call(this, req, ...rest);
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k]));
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const withRouter = (node: ReactNode) => h(AppRouterContext.Provider, { value: ROUTER }, node);
const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;

/** The text of every heading h1–h6, in order. */
const headings = (html: string) => [...html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => m[2].replace(/<[^>]*>/g, ""));

/** The rendered text: no tags, no script/style, entities decoded. */
const textOf = (html: string) =>
  html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

type VerifyCopy = { h1: string; lede: string; expires: string; passwordH2: string; passwordLede: string };
type Kicker = { rail: string };

function assertCodeStep(html: string, V: VerifyCopy, A: Kicker, p: { digits: number; minutes: number }, where: string) {
  assert.deepEqual(headings(html), [V.h1], `${where}: ONE heading, « ${V.h1} »`);
  assert.ok(html.includes(`>${esc(V.h1)}</h1>`), `${where}: it is the h1`);
  assert.ok(html.includes(esc(fill(V.lede, { digits: p.digits }))), `${where}: the code lede`);
  assert.ok(html.includes(esc(fill(V.expires, { minutes: p.minutes }))), `${where}: the code hint`);
  assert.ok(html.includes(esc(A.rail)), `${where}: the kicker`);
  assert.ok(!html.includes(esc(V.passwordH2)), `${where}: no password heading yet`);
}

function assertPasswordStep(html: string, V: VerifyCopy, A: Kicker, p: { digits: number; minutes: number; setupMinutes: number }, where: string) {
  assert.deepEqual(headings(html), [V.passwordH2], `${where}: ONE heading, « ${V.passwordH2} »`);
  assert.ok(html.includes(`>${esc(V.passwordH2)}</h1>`), `${where}: it is the h1`);
  assert.ok(html.includes(esc(fill(V.passwordLede, { minutes: p.setupMinutes }))), `${where}: the lede, ${p.setupMinutes} minutes`);
  assert.ok(html.includes(esc(A.rail)), `${where}: the kicker stays`);
  assert.ok(!html.includes(esc(fill(V.expires, { minutes: p.minutes }))), `${where}: no code hint`);
  assert.ok(!html.includes(esc(fill(V.lede, { digits: p.digits }))), `${where}: no code lede`);
  assert.ok(!html.includes(esc(V.h1)), `${where}: no « ${V.h1} »`);
}

/** The first element of `type` with an `onSubmit`, in an element tree (no component is rendered). */
function findForm(node: unknown): { onSubmit: (e: unknown) => Promise<void> } | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = findForm(n);
      if (f) return f;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const props = node.props as Record<string, unknown>;
  if (node.type === "form" && typeof props.onSubmit === "function") return props as { onSubmit: (e: unknown) => Promise<void> };
  for (const v of Object.values(props)) {
    const f = findForm(v);
    if (f) return f;
  }
  return null;
}

async function main() {
  const { VOX_MESSAGES, voxMessages } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { PageHead } = await import("../../components/vox/Section");
  const { AuthPanel } = await import("../../components/vox/AuthPanel");
  const { VerifyEmailForm } = await import("../../components/vox/VerifyEmailForm");
  const { renderVerifyPage } = await import("../../app/vox-site/[locale]/auth-render");
  const { checkInboxPageProps } = await import("../../lib/auth/check-inbox");
  const { SETUP_TTL_MINUTES } = await import("../../lib/auth/signup-setup-policy");
  const { VERIFY_CODE_PATH } = await import("../../lib/auth/signup-code-client");
  const { driver } = await import("./lib/react-hook-driver-state");
  const { SITE_HEADER } = await import("../../lib/site-from-headers");

  type VoxLocale = (typeof VOX_LOCALES)[number];
  const renderVox = (l: VoxLocale, node: ReactNode) => renderToStaticMarkup(withRouter(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, node)));

  // ── 1a. The code step: the server HTML and the client's first render ─────
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.equal(SETUP_TTL_MINUTES, 10, "the password step's validity (lib/auth/signup-setup-policy.ts)");
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth;
    const p = checkInboxPageProps("vox", l, "new@example.test");
    assert.equal(p.setupMinutes, SETUP_TTL_MINUTES, `${l}: the page's setupMinutes is SETUP_TTL_MINUTES`);
    const server = renderVox(l, (await renderVerifyPage(l, { email: "new@example.test" })) as ReactElement);
    assertCodeStep(server, A.verify, A, p, `vox ${l} server`);
    const client = renderVox(l, h(VerifyEmailForm, p));
    assertCodeStep(client, A.verify, A, p, `vox ${l} client`);
  }
  assert.equal(VOX_MESSAGES.fr.Vox.auth.verify.h1, "Vérifiez votre boîte mail");
  assert.equal(VOX_MESSAGES.fr.Vox.auth.rail, "Votre compte");
  console.log("  ✓ 1a. code step fr/en: « Vérifiez votre boîte mail » + code lede + code hint, one heading (server HTML + client)");

  // ── 1b. The password step: the client form driven past a right code ─────
  const RealFormData = globalThis.FormData;
  const realFetch = globalThis.fetch;
  const stepThree = async (l: VoxLocale) => {
    const p = checkInboxPageProps("vox", l, "new@example.test");
    let tree: ReactElement | null = null;
    const Probe = () => {
      driver.cursor = 0;
      tree = VerifyEmailForm(p) as ReactElement;
      return tree;
    };
    const calls: { url: string; body: unknown }[] = [];
    driver.store = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body ?? "null")) });
      return new Response(JSON.stringify({ ok: true, setup: "mock-setup-token" }), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    // The code form's FormData: the typed code (no DOM here).
    globalThis.FormData = class {
      constructor(private readonly form: { values: Record<string, string> }) {}
      get(name: string) {
        return this.form.values[name] ?? null;
      }
    } as unknown as typeof FormData;
    try {
      const before = renderVox(l, h(Probe));
      const form = findForm(tree);
      assert.ok(form, `${l}: the code form`);
      await form.onSubmit({ preventDefault() {}, currentTarget: { values: { code: "123456" } } });
      assert.deepEqual(calls, [{ url: VERIFY_CODE_PATH, body: { email: "new@example.test", code: "123456" } }], `${l}: one verify request`);
      const after = renderVox(l, h(Probe));
      assert.ok(!after.includes("mock-setup-token"), `${l}: the token is not in the DOM`);
      return { before, after, p };
    } finally {
      driver.store = null;
      globalThis.FormData = RealFormData;
      globalThis.fetch = realFetch;
    }
  };
  const driven: Record<string, string> = {};
  for (const l of VOX_LOCALES) {
    const A = VOX_MESSAGES[l].Vox.auth;
    const { before, after, p } = await stepThree(l);
    assertCodeStep(before, A.verify, A, p, `vox ${l} driven, before the code`);
    assertPasswordStep(after, A.verify, A, p, `vox ${l} driven, after a right code`);
    assert.ok(/name="password"/.test(after) && !/name="code"/.test(after), `vox ${l}: the password form replaced the code form`);
    assert.ok(after.includes(`href="${p.signInHref}"`) && after.includes(`href="${p.forgotHref}"`), `vox ${l}: both links stay`);
    driven[l] = after;
  }
  assert.equal(VOX_MESSAGES.fr.Vox.auth.verify.passwordH2, "Choisissez votre mot de passe");
  assert.ok(driven.fr.includes(esc("Vous avez 10 minutes pour choisir votre mot de passe.")), "fr: the 10-minute sentence");
  assert.ok(driven.en.includes(esc("You have 10 minutes to choose your password.")), "en: the 10-minute sentence");
  console.log("  ✓ 1b. password step fr/en (driven, verify mocked): « Choisissez votre mot de passe » once (h1), 10-minute lede, no code hint, kicker kept");

  // ── 1c. Mutants ──────────────────────────────────────────────────────────
  {
    const l = "fr" as const;
    const A = VOX_MESSAGES[l].Vox.auth;
    const V = A.verify;
    const p = checkInboxPageProps("vox", l, "new@example.test");
    // (a) the old page: the server header stays on the code step, the form has its own h2.
    const old = renderVox(
      l,
      h(
        Fragment,
        null,
        h(PageHead, { label: A.rail, title: V.h1, lede: fill(V.lede, { digits: p.digits }) }),
        h(AuthPanel, { aside: h("p", { className: "vx-note" }, fill(V.expires, { minutes: p.minutes })) }, h("form", null, h("h2", null, V.passwordH2), h("p", null, fill(V.passwordLede, { minutes: p.setupMinutes })))),
      ),
    );
    assert.throws(() => assertPasswordStep(old, V, A, p, "mutant old page"), /ONE heading/);
    // (b) the code hint left under the password form.
    const hint = driven.fr.replace("</form>", `</form><p>${esc(fill(V.expires, { minutes: p.minutes }))}</p>`);
    assert.throws(() => assertPasswordStep(hint, V, A, p, "mutant hint"), /no code hint/);
    // (c) a second heading with the same text.
    const twice = driven.fr.replace("<form", `<h2>${esc(V.passwordH2)}</h2><form`);
    assert.throws(() => assertPasswordStep(twice, V, A, p, "mutant duplicate heading"), /ONE heading/);
    // (d) a validity that is not SETUP_TTL_MINUTES.
    const fifteen = driven.fr.replace(esc(fill(V.passwordLede, { minutes: SETUP_TTL_MINUTES })), esc(fill(V.passwordLede, { minutes: 15 })));
    assert.throws(() => assertPasswordStep(fifteen, V, A, p, "mutant 15 min"), /10 minutes/);
    // (e) the kicker dropped.
    assert.throws(() => assertPasswordStep(driven.fr.replace(esc(A.rail), ""), V, A, p, "mutant no kicker"), /kicker/);
    // (f) the code step check refuses the password step, and a code step without its hint.
    assert.throws(() => assertCodeStep(driven.fr, V, A, p, "mutant code check on step 3"), /ONE heading/);
    const server = renderVox(l, (await renderVerifyPage(l, { email: "new@example.test" })) as ReactElement);
    assert.throws(() => assertCodeStep(server.replace(esc(fill(V.expires, { minutes: p.minutes })), ""), V, A, p, "mutant no hint"), /code hint/);
  }
  console.log("  ✓ 1c. mutants fail: old server header + form h2, hint kept, duplicate heading, 15 min, no kicker, code-step checks");

  // ── 2. Reception fr: one spelling, « e-mail » ─────────────────────────────
  const { readFileSync } = await import("node:fs");
  const messages = (l: string) => JSON.parse(readFileSync(join(__dirname, "..", "..", "messages", `${l}.json`), "utf8"));
  const { SignupContent } = await import("../../app/[locale]/signup/signup-content");
  const { ForgotPasswordView } = await import("../../components/password-reset/views");
  const { RESET_TOKEN_TTL_MINUTES } = await import("../../lib/password-reset/policy");
  const LocaleLayout = (await import("../../app/[locale]/layout")).default;
  const LoginPage = (await import("../../app/[locale]/login/page")).default;

  const BARE_EMAIL = /\bemail\b/i;
  const assertOneSpelling = (html: string, where: string) => {
    const text = textOf(html);
    assert.doesNotMatch(text, BARE_EMAIL, `${where}: no « Email » / « EMAIL » / « email »`);
    assert.match(text, /\be-mail\b/i, `${where}: « e-mail »`);
  };
  const renderReception = (l: string, node: ReactNode, msgs: unknown = messages(l)) =>
    renderToStaticMarkup(withRouter(h(Intl, { locale: l, messages: msgs, timeZone: "UTC" }, node)));
  const signup = (msgs?: unknown) =>
    renderReception("fr", h(SignupContent, { error: undefined, door: "reception", googleOnThisSite: true, handleSignup: async () => {}, startGoogleSignup: async () => {} }), msgs);
  const forgot = (msgs?: unknown) => renderReception("fr", h(ForgotPasswordView, { locale: "fr", minutes: RESET_TOKEN_TTL_MINUTES }), msgs);
  setRequestHeaders({});
  const login = async () => {
    const page = (await LoginPage({ params: Promise.resolve({ locale: "fr" }), searchParams: Promise.resolve({}) })) as ReactElement;
    return renderToStaticMarkup((await LocaleLayout({ children: page, params: Promise.resolve({ locale: "fr" }) })) as ReactElement);
  };

  const fr = messages("fr");
  const signupHtml = signup();
  assertOneSpelling(signupHtml, "fr /signup");
  assert.ok(signupHtml.includes(`>${esc(fr.Signup.emailLabel)}<`) && fr.Signup.emailLabel === "Adresse e-mail", "fr /signup: « Adresse e-mail »");
  assert.ok(signupHtml.includes(`>${esc("ou avec un e-mail")}<`), "fr /signup: the divider « ou avec un e-mail » (uppercased by CSS)");
  assertOneSpelling(await login(), "fr /login");
  assertOneSpelling(forgot(), "fr /forgot-password");
  // The copy that renders only in some states (the already-registered dialog) and the code page.
  for (const ns of [fr.Signup, fr.Login, fr.PasswordReset.forgot, fr.VerifyEmail]) {
    for (const [k, v] of Object.entries(ns as Record<string, unknown>)) {
      if (typeof v === "string") assert.doesNotMatch(v, BARE_EMAIL, `fr ${k}: « e-mail »`);
    }
  }
  assert.deepEqual(
    [fr.Signup.emailLabel, fr.Login.emailLabel, fr.PasswordReset.forgot.emailLabel, fr.VerifyEmail.emailLabel],
    ["Adresse e-mail", "Adresse e-mail", "Adresse e-mail", "Adresse e-mail"],
    "fr: one label on the four pages",
  );
  // en / he unchanged.
  assert.equal(messages("en").Signup.emailLabel, "Email");
  assert.equal(messages("he").Signup.emailLabel, "אימייל");
  // Mutants: the old copy fails.
  {
    const oldLabel = { ...fr, Signup: { ...fr.Signup, emailLabel: "Email" } };
    assert.throws(() => assertOneSpelling(signup(oldLabel), "mutant label"), /no « Email »/);
    const oldDivider = { ...fr, Signup: { ...fr.Signup, orDivider: "ou avec un email" } };
    assert.throws(() => assertOneSpelling(signup(oldDivider), "mutant divider"), /no « Email »/);
    const oldForgot = { ...fr, PasswordReset: { ...fr.PasswordReset, forgot: { ...fr.PasswordReset.forgot, emailLabel: "EMAIL" } } };
    assert.throws(() => assertOneSpelling(forgot(oldForgot), "mutant forgot"), /no « Email »/);
    // "e-mail" itself is not caught by the word check.
    assert.doesNotMatch("Adresse e-mail · OU AVEC UN E-MAIL", BARE_EMAIL);
  }
  console.log("  ✓ 2. reception fr /signup /login /forgot-password: « e-mail » only (label, divider, dialog copy); en/he unchanged; old copy fails");

  // ── 3. Reception's public pages describe today's sign-up (#536) ─────────
  // The landing's sign-up step: the address, a code, the password; no plan
  // (none is chosen at sign-up: app/[locale]/signup/signup-content.tsx, the
  // trial is TRIAL_PLAN_KEY in app/[locale]/signup/page.tsx).
  const LANDING_LINE = {
    fr: "Votre adresse e-mail, un code de vérification, votre mot de passe. C'est tout.",
    en: "Your email address, a verification code, your password. That's it.",
    he: "כתובת אימייל, קוד אימות, סיסמה. זהו.",
  } as const;
  for (const l of ["fr", "en", "he"] as const) assert.equal(messages(l).TwoMinutes.steps.signup.sub, LANDING_LINE[l], `${l}: the landing's sign-up line`);
  const OLD_FLOW = /\b4 chiffres\b|\b4-digit\b|\bfour-digit\b|4 ספרות|lien de (vérification|confirmation)|verification link|confirmation link|קישור (אימות|לאימות)/i;
  const assertCurrentFlow = (html: string, l: string, where: string) => {
    const text = textOf(html);
    assert.doesNotMatch(text, OLD_FLOW, `${where}: no old sign-up (4-digit code, verification link)`);
    if (l === "fr") assert.doesNotMatch(text, BARE_EMAIL, `${where}: no « Email » / « EMAIL » / « email »`);
  };
  // A prerender (it waits for the lazy sections the home loads), not a static render.
  const { prerenderToNodeStream } = await import("react-dom/static");
  const inLayout = async (l: string, page: ReactElement) => {
    const tree = withRouter((await LocaleLayout({ children: page, params: Promise.resolve({ locale: l }) })) as ReactElement);
    const { prelude } = await prerenderToNodeStream(tree);
    let out = "";
    for await (const chunk of prelude) out += String(chunk);
    return out;
  };
  const Home = (await import("../../app/[locale]/page")).default;
  const Sales = (await import("../../app/[locale]/sales/page")).default;
  const Connect = (await import("../../app/[locale]/connect/page")).default;
  const Help = (await import("../../app/[locale]/agent-address-help/page")).default;
  const SignupPage = (await import("../../app/[locale]/signup/page")).default;
  const PUBLIC: Record<string, (l: string) => Promise<ReactElement>> = {
    home: (l) => Home({ params: Promise.resolve({ locale: l }) }) as Promise<ReactElement>,
    sales: (l) => Sales({ params: Promise.resolve({ locale: l }) }) as Promise<ReactElement>,
    connect: (l) => Connect({ params: Promise.resolve({ locale: l }) }) as Promise<ReactElement>,
    "agent-address-help": (l) => Help({ params: Promise.resolve({ locale: l }) }) as Promise<ReactElement>,
    signup: (l) => SignupPage({ params: Promise.resolve({ locale: l }), searchParams: Promise.resolve({}) }) as Promise<ReactElement>,
    login: (l) => LoginPage({ params: Promise.resolve({ locale: l }), searchParams: Promise.resolve({}) }) as Promise<ReactElement>,
  };
  const homeFr = await inLayout("fr", await PUBLIC.home("fr"));
  for (const l of ["fr", "en", "he"] as const) {
    for (const [name, page] of Object.entries(PUBLIC)) assertCurrentFlow(await inLayout(l, await page(l)), l, `${l} /${name}`);
    assertCurrentFlow(renderReception(l, h(ForgotPasswordView, { locale: l, minutes: RESET_TOKEN_TTL_MINUTES })), l, `${l} /forgot-password`);
    const home = l === "fr" ? homeFr : await inLayout(l, await PUBLIC.home(l));
    assert.ok(home.includes(esc(LANDING_LINE[l])), `${l} /: the new sign-up line is on the landing`);
  }
  // Mutants: each old sentence fails on the rendered landing.
  {
    const old = [
      ["fr", "Email, mot de passe, plan choisi. C'est tout."],
      ["fr", "Saisissez le code à 4 chiffres."],
      ["fr", "Cliquez sur le lien de vérification."],
      ["en", "Enter the 4-digit code."],
      ["en", "Click the verification link."],
      ["he", "הזינו את הקוד בן 4 ספרות."],
    ] as const;
    for (const [l, s] of old) {
      const mutant = homeFr.replace(esc(LANDING_LINE.fr), esc(s));
      assert.throws(() => assertCurrentFlow(mutant, l, `mutant ${s}`), /no old sign-up|no « Email »/);
    }
    assert.ok(!homeFr.replace(esc(LANDING_LINE.fr), "x").includes(esc(LANDING_LINE.fr)), "mutant: the line removed is caught");
  }
  console.log("  ✓ 3. public pages fr/en/he (home + pricing + FAQ, sales, connect, agent help, signup, login, forgot): today's sign-up, no 4-digit code / verification link, fr « e-mail »; mutants fail");

  console.log("\nsignup-step3-copy: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

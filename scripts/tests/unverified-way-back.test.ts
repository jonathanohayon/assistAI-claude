// Neutral sign-up (VP): a password sign-in of an UNVERIFIED account gets the
// generic error (no oracle). Its way forward is the SIGN-UP link: signing up
// again → a fresh code → the password step. So every sign-in page shows a
// plain sign-up link, in every state, on the site's own sign-up path:
//   1. reception /<fr|en|he>/login (the REAL page in the REAL [locale] layout),
//      the error state included: visible text Login.signupLink, href
//      signUpPath("reception", l);
//   2. vox /<fr|en>/connexion: auth.signIn.signUpLink → signUpPath("vox", l)
//      (it lands on the refused-sign-up notice until stage 2: the link exists);
//   3. a mutant page without the link is caught.
// Mock data only. Run with:  npx tsx scripts/tests/unverified-way-back.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { setRequestHeaders } from "./lib/site-render-harness";

// "@/auth" (NextAuth + the DB adapter) is replaced by a fake: nobody signed in.
const FAKE_AUTH = join(__dirname, "lib", "login-fake-auth.ts");
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  if (req === "@/auth") return FAKE_AUTH;
  return resolveNext.call(this, req, ...rest);
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const RECEPTION_LOCALES = ["fr", "en", "he"] as const;

/** The link: an <a> whose href is `href` and whose visible text is `text`. Returns the problems. */
function signUpLinkProblems(html: string, href: string, text: string): string[] {
  const links = [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].filter(([, attrs]) => attrs.includes(`href="${href}"`));
  if (!links.length) return [`no <a href="${href}">`];
  const visible = links.some(([, , inner]) => inner.replace(/<[^>]+>/g, "").trim() === esc(text));
  return visible ? [] : [`<a href="${href}"> without the text « ${text} »`];
}

async function main() {
  const { signUpPath } = await import("../../lib/auth/sign-in-path");
  const { SITE_HEADER } = await import("../../lib/site-from-headers");

  // ── 1. Reception /login, every state (the generic error included) ───────
  const LocaleLayout = (await import("../../app/[locale]/layout")).default;
  const LoginPage = (await import("../../app/[locale]/login/page")).default;
  setRequestHeaders({});
  const renderLogin = async (l: string, search: Record<string, string>) => {
    const page = (await LoginPage({ params: Promise.resolve({ locale: l }), searchParams: Promise.resolve(search) })) as ReactElement;
    return renderToStaticMarkup((await LocaleLayout({ children: page, params: Promise.resolve({ locale: l }) })) as ReactElement);
  };
  for (const l of RECEPTION_LOCALES) {
    const Login = (await import(`../../messages/${l}.json`)).default.Login as Record<string, string>;
    const STATES: Record<string, string>[] = [{}, { error: "CredentialsSignin" }, { error: "CredentialsSignin", code: "credentials" }];
    for (const search of STATES) {
      const html = await renderLogin(l, search);
      const where = `/${l}/login?${new URLSearchParams(search)}`;
      assert.deepEqual(signUpLinkProblems(html, signUpPath("reception", l), Login.signupLink), [], `${where}: the sign-up link`);
      if ("error" in search) assert.ok(html.includes(esc(Login.errBadCredentials)), `${where}: the ONE generic error`);
    }
  }
  console.log("  ✓ 1. reception /login (fr/en/he, the generic error state too): Login.signupLink → /<l>/signup");

  // ── 2. Vox /connexion ────────────────────────────────────────────────────
  const { renderSignInPage } = await import("../../app/vox-site/[locale]/auth-render");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { voxMessages, VOX_MESSAGES } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const l of VOX_LOCALES) {
    for (const google of [true, false]) {
      for (const search of [{}, { error: "CredentialsSignin" }]) {
        const page = (await renderSignInPage(l, search, {
          userId: async () => null,
          signInAction: () => async (s) => s,
          signUpAction: () => async (s) => s,
          resetLinkMinutes: 30,
          googleOnThisSite: google,
        })) as ReactElement;
        const html = renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, page)));
        assert.deepEqual(
          signUpLinkProblems(html, signUpPath("vox", l), VOX_MESSAGES[l].Vox.auth.signIn.signUpLink),
          [],
          `vox /${l}/connexion google=${google} ${JSON.stringify(search)}: the sign-up link`,
        );
      }
    }
  }
  console.log("  ✓ 2. vox /connexion (fr/en, Google on/off, error state): the sign-up link → signUpPath('vox', l)");

  // ── 3. Mutants ───────────────────────────────────────────────────────────
  setRequestHeaders({});
  const fr = (await import("../../messages/fr.json")).default.Login as Record<string, string>;
  const real = await renderLogin("fr", {});
  const withoutLink = real.replace(/<a\b[^>]*href="\/fr\/signup"[^>]*>[\s\S]*?<\/a>/g, "");
  assert.notDeepEqual(signUpLinkProblems(withoutLink, "/fr/signup", fr.signupLink), [], "mutant: the link removed is caught");
  const emptyText = real.replace(/(<a\b[^>]*href="\/fr\/signup"[^>]*>)[\s\S]*?(<\/a>)/g, "$1$2");
  assert.notDeepEqual(signUpLinkProblems(emptyText, "/fr/signup", fr.signupLink), [], "mutant: a link without its text is caught");
  assert.notDeepEqual(signUpLinkProblems(real, "/en/signup", fr.signupLink), [], "mutant: another locale's path is caught");
  console.log("  ✓ 3. mutants: link removed, text removed, wrong path — each caught");
  console.log("unverified-way-back: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

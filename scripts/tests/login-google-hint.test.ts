// The static Google line on the sign-in pages (VP): « Vous vous êtes inscrit
// avec Google ? Utilisez le bouton Google. », the same for every visitor,
// shown ONLY where the Google button itself is shown (same server condition):
//   1. reception /<fr|en|he>/login (also leads'): the REAL page renders the
//      button and the line together, in every state; the block renders both
//      or neither (show on / off); Hebrew page is dir="rtl";
//   2. vox /<fr|en>/connexion: googleOnThisSite (perHostAuth()) false → no
//      button, no line (today); true → both;
//   3. fr / en / he parity of the copy;
//   4. the old per-address "use Google" notice copy is never rendered;
//   5. each rule is shown to fail on a mutant.
// Mock data only. Run with:  npx tsx scripts/tests/login-google-hint.test.ts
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
const count = (html: string, s: string) => html.split(esc(s)).length - 1;

// The old copy (Login.useGoogleNotice before #531), written out so this test
// holds whether the key still exists or not.
const OLD_NOTICE = [
  "Ce compte utilise la connexion Google",
  "This account uses Google sign-in",
  "החשבון משתמש בהתחברות Google",
];

const RECEPTION_LOCALES = ["fr", "en", "he"] as const;
type Copy = { button: string; hint: string; or: string };

/** Rule: the line is there iff the button is there, each at most once. */
function assertTogether(html: string, c: Copy, shown: boolean, where: string) {
  assert.equal(count(html, c.button), shown ? 1 : 0, `${where}: Google button ${shown ? "shown once" : "absent"}`);
  assert.equal(count(html, c.hint), shown ? 1 : 0, `${where}: Google line ${shown ? "shown once" : "absent"}`);
}

function assertNoOldNotice(html: string, where: string) {
  for (const s of OLD_NOTICE) assert.ok(!html.includes(esc(s)), `${where}: old use_google notice not rendered (${s})`);
}

async function main() {
  const msgs = Object.fromEntries(
    await Promise.all(RECEPTION_LOCALES.map(async (l) => [l, (await import(`../../messages/${l}.json`)).default] as const)),
  ) as Record<(typeof RECEPTION_LOCALES)[number], { Login: Record<string, string> }>;
  const copy = (l: (typeof RECEPTION_LOCALES)[number]): Copy => ({
    button: msgs[l].Login.continueWithGoogle,
    hint: msgs[l].Login.googleHint,
    or: msgs[l].Login.orDivider,
  });

  // ── 3. Copy parity (reception fr / en / he) ────────────────────────────
  assert.equal(copy("fr").hint, "Vous vous êtes inscrit avec Google ? Utilisez le bouton Google.");
  assert.equal(copy("en").hint, "Signed up with Google? Use the Google button.");
  assert.match(copy("he").hint, /[֐-׿]/, "he: Hebrew text");
  assert.match(copy("he").hint, /Google/, "he: the brand stays in Latin");
  assert.equal(new Set(RECEPTION_LOCALES.map((l) => copy(l).hint)).size, 3, "three distinct translations");
  for (const l of RECEPTION_LOCALES) assert.ok(!OLD_NOTICE.some((s) => copy(l).hint.includes(s)), `${l}: not the old notice`);
  console.log("  ✓ copy: fr / en / he present, distinct, Hebrew with Latin 'Google'");

  // ── 1a. The block: both or neither ─────────────────────────────────────
  const { LoginGoogleBlock } = await import("../../app/[locale]/login/google-block");
  const action = async () => {};
  for (const l of RECEPTION_LOCALES) {
    const c = copy(l);
    for (const show of [true, false]) {
      const html = renderToStaticMarkup(h(LoginGoogleBlock, { show, action, buttonLabel: c.button, hint: c.hint, orLabel: c.or }));
      assertTogether(html, c, show, `block ${l} show=${show}`);
      assert.equal(html.split(`>${esc(c.or)}<`).length - 1, show ? 1 : 0, `block ${l} show=${show}: separator`);
    }
  }
  // Mutant: the line outside the condition (shown without the button).
  {
    const c = copy("fr");
    const mutant = renderToStaticMarkup(h("div", null, null, h("p", null, c.hint)));
    assert.throws(() => assertTogether(mutant, c, false, "mutant line-without-button"), /Google line/);
    const noLine = renderToStaticMarkup(h("div", null, h("form", null, h("button", null, c.button))));
    assert.throws(() => assertTogether(noLine, c, true, "mutant button-without-line"), /Google line/);
  }
  console.log("  ✓ block: show → button + line + separator; hidden → none of them (2 mutants fail)");

  // ── 1b. The REAL reception page, inside the REAL [locale] layout ───────
  const LocaleLayout = (await import("../../app/[locale]/layout")).default;
  const LoginPage = (await import("../../app/[locale]/login/page")).default;
  const hasOldKey = RECEPTION_LOCALES.some((l) => "useGoogleNotice" in msgs[l].Login);
  const STATES: Record<string, string>[] = [
    {},
    { error: "CredentialsSignin", code: "credentials" },
    { error: "RateLimited" },
    { reason: "idle" },
    { door: "leads" },
    // Before #531 the page still answers ?notice=use_google; after it, that
    // URL must not bring the old notice back either.
    ...(hasOldKey ? [] : [{ notice: "use_google" }, { error: "CredentialsSignin", notice: "use_google" }]),
  ];
  setRequestHeaders({});
  const renderLogin = async (l: string, search: Record<string, string>) => {
    const page = (await LoginPage({ params: Promise.resolve({ locale: l }), searchParams: Promise.resolve(search) })) as ReactElement;
    return renderToStaticMarkup((await LocaleLayout({ children: page, params: Promise.resolve({ locale: l }) })) as ReactElement);
  };
  for (const l of RECEPTION_LOCALES) {
    for (const search of STATES) {
      const where = `/${l}/login?${new URLSearchParams(search)}`;
      const html = await renderLogin(l, search);
      assertTogether(html, copy(l), true, where);
      assertNoOldNotice(html, where);
      // The line sits right under the button, before the "or" separator.
      const iButton = html.indexOf(esc(copy(l).button));
      const iHint = html.indexOf(esc(copy(l).hint));
      const iOr = html.indexOf(`>${esc(copy(l).or)}<`);
      assert.ok(iButton < iHint && iHint < iOr, `${where}: button, then the line, then the separator`);
      assert.match(html, new RegExp(`^<html lang="${l}" dir="${l === "he" ? "rtl" : "ltr"}"`), `${where}: lang / dir`);
    }
  }
  // Mutants: the page check fails when the line is missing, and when the old notice is back.
  {
    const html = await renderLogin("he", {});
    assert.throws(() => assertTogether(html.replace(esc(copy("he").hint), ""), copy("he"), true, "mutant he no line"), /Google line/);
    assert.throws(() => assertNoOldNotice(html + `<p>${esc(OLD_NOTICE[2])}</p>`, "mutant old notice"), /old use_google/);
    assert.doesNotMatch(html.replace('dir="rtl"', 'dir="ltr"'), /^<html lang="he" dir="rtl"/, "mutant ltr is caught");
  }
  console.log(`  ✓ reception /login fr / en / he: button + line together in ${STATES.length} states, he dir="rtl", no old notice (mutants fail)`);

  // ── 1c. The notice styles: the guess limit is an amber status, every other error a red alert ──
  {
    const AMBER = '<p role="status" class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">';
    const RED = '<p role="alert" class="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">';
    type Login = { errRetrySoon: string; errBadCredentials: string };
    const assertNoticeStyle = (html: string, L: Login, limited: boolean, where: string) => {
      assert.equal(html.includes(AMBER + esc(L.errRetrySoon) + "</p>"), limited, `${where}: retry-soon in the amber status box`);
      assert.equal(html.includes(RED + esc(L.errBadCredentials) + "</p>"), !limited, `${where}: bad credentials in the red alert box`);
      assert.equal(html.includes('role="alert"'), !limited, `${where}: role="alert" only for a non-limit error`);
    };
    for (const l of RECEPTION_LOCALES) {
      const L = msgs[l].Login as unknown as Login;
      assert.ok(L.errRetrySoon, `${l}: errRetrySoon exists`);
      for (const search of [{ error: "RateLimited" }, { error: "CredentialsSignin", code: "rate_limited" }] as Record<string, string>[]) {
        assertNoticeStyle(await renderLogin(l, search), L, true, `/${l}/login?${new URLSearchParams(search)}`);
      }
      for (const search of [{ error: "CredentialsSignin", code: "credentials" }, { error: "Configuration" }] as Record<string, string>[]) {
        assertNoticeStyle(await renderLogin(l, search), L, false, `/${l}/login?${new URLSearchParams(search)}`);
      }
    }
    // Mutants: the limit back in the red alert box; a bad password in the amber box.
    const L = msgs.fr.Login as unknown as Login;
    const limited = await renderLogin("fr", { error: "RateLimited" });
    assert.throws(() => assertNoticeStyle(limited.replace(AMBER, RED), L, true, "mutant limit red"), /amber status box/);
    const bad = await renderLogin("fr", { error: "CredentialsSignin" });
    assert.throws(() => assertNoticeStyle(bad.replace(RED, AMBER), L, false, "mutant bad amber"), /red alert box/);
  }
  console.log("  ✓ notices: rate-limited → amber role=status, other errors → red role=alert (2 mutants fail)");

  // ── 1d. The Google block per site: siteAuthAvailable(request site) ─────
  {
    const { SITE_HEADER } = await import("../../lib/site-from-headers");
    const KEYS = ["SITE_HOSTS", "AUTH_URL", "NEXTAUTH_URL"] as const;
    type Env = Partial<Record<(typeof KEYS)[number], string>>;
    const saved: Env = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    const setEnv = (env: Env) => {
      for (const k of KEYS) {
        if (env[k] === undefined) delete process.env[k];
        else process.env[k] = env[k];
      }
    };
    const HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
    const ENVS: { name: string; env: Env; perHost: boolean }[] = [
      { name: "AUTH_URL pinned (today)", env: { SITE_HOSTS: HOSTS, AUTH_URL: "https://aitamara.example.com" }, perHost: false },
      { name: "no SITE_HOSTS", env: {}, perHost: false },
      { name: "per host", env: { SITE_HOSTS: HOSTS }, perHost: true },
    ];
    const assertBlock = (html: string, c: Copy, shown: boolean, where: string) => {
      assertTogether(html, c, shown, where);
      assert.equal(html.split(`>${esc(c.or)}<`).length - 1, shown ? 1 : 0, `${where}: separator ${shown ? "shown" : "absent"}`);
    };
    try {
      for (const { name, env, perHost } of ENVS) {
        setEnv(env);
        for (const site of ["reception", "leads"] as const) {
          setRequestHeaders({ [SITE_HEADER]: site });
          const shown = site === "reception" || perHost;
          for (const l of RECEPTION_LOCALES) {
            const html = await renderLogin(l, {});
            assertBlock(html, copy(l), shown, `${site} /${l}/login, ${name}`);
            // The e-mail form is there either way.
            assert.ok(html.includes('name="password"'), `${site} /${l}/login, ${name}: e-mail form`);
          }
        }
      }
      // Mutants: leads showing Google while per-host is off; reception losing it.
      setEnv(ENVS[0].env);
      setRequestHeaders({ [SITE_HEADER]: "leads" });
      const leadsOff = await renderLogin("en", {});
      setRequestHeaders({ [SITE_HEADER]: "reception" });
      const receptionOn = await renderLogin("en", {});
      assert.throws(() => assertBlock(receptionOn, copy("en"), false, "mutant leads shows Google"), /Google button/);
      assert.throws(() => assertBlock(leadsOff, copy("en"), true, "mutant reception hides Google"), /Google button/);
    } finally {
      setEnv(saved);
      setRequestHeaders({});
    }
  }
  console.log("  ✓ /login Google block: reception always; leads only per host (button + line + separator); mutants fail");

  // ── 2. vox /connexion: the line goes with googleOnThisSite ─────────────
  const { renderSignInPage } = await import("../../app/vox-site/[locale]/auth-render");
  const { defaultVoxAuthPageDeps } = await import("../../app/vox-site/[locale]/auth-deps");
  const { VOX_MESSAGES, voxMessages } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { SITE_HEADER } = await import("../../lib/site-from-headers");
  type VoxDeps = Parameters<typeof renderSignInPage>[2];
  const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  const voxDeps = (google: boolean): VoxDeps => ({
    userId: async () => null,
    signInAction: () => async (s) => s,
    signUpAction: () => async (s) => s,
    readAccount: async () => null,
    resetLinkMinutes: 60,
    code: { digits: 6, minutes: 10 },
    googleOnThisSite: google,
  });
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const renderVox = async (l: (typeof VOX_LOCALES)[number], d: VoxDeps) =>
    renderToStaticMarkup(
      h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, (await renderSignInPage(l, {}, d)) as ReactElement)),
    );
  const voxCopy = (l: (typeof VOX_LOCALES)[number]): Copy => {
    const A = VOX_MESSAGES[l].Vox.auth;
    return { button: A.google, hint: A.signIn.googleHint, or: A.or };
  };
  assert.equal(voxCopy("fr").hint, copy("fr").hint, "vox fr: the VP's line");
  assert.equal(voxCopy("en").hint, copy("en").hint, "vox en: the VP's line");

  // No vox sign-in error names Google: the button is hidden until stage 2,
  // and the static line (shown only with it) carries the hint.
  const assertNoGoogleInErrors = (errors: Record<string, string>, where: string) => {
    for (const [k, v] of Object.entries(errors)) assert.doesNotMatch(v, /google/i, `${where} errors.${k}: no Google mention`);
  };
  for (const l of VOX_LOCALES) {
    const S = VOX_MESSAGES[l].Vox.auth.signIn;
    assertNoGoogleInErrors(S.errors, `vox ${l}`);
    assertNoGoogleInErrors({ authError: S.authError }, `vox ${l}`);
  }
  assert.equal(VOX_MESSAGES.fr.Vox.auth.signIn.errors.credentials, "Adresse e-mail ou mot de passe incorrect.");
  assert.equal(VOX_MESSAGES.en.Vox.auth.signIn.errors.credentials, "Wrong e-mail address or password.");
  // Mutant: the old credentials copy is caught.
  assert.throws(
    () => assertNoGoogleInErrors({ credentials: "Wrong e-mail address or password. If you created your account with Google, use “Continue with Google”." }, "mutant"),
    /no Google mention/,
  );
  console.log("  ✓ vox sign-in errors: none mentions Google (mutant: the old credentials copy fails)");

  // Today (stage 1): the REAL deps with no per-host env → neither.
  const KEYS = ["SITE_HOSTS", "AUTH_URL", "NEXTAUTH_URL"] as const;
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const setEnv = (env: Partial<Record<(typeof KEYS)[number], string>>) => {
    for (const k of KEYS) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  };
  try {
    const VALID = "reception=aitamara.example.com;vox=vox.aitamara.example.com";
    const ENVS = [
      { name: "AUTH_URL pinned (today)", env: { SITE_HOSTS: VALID, AUTH_URL: "https://aitamara.example.com" }, google: false },
      { name: "no SITE_HOSTS", env: {}, google: false },
      { name: "per host (stage 2)", env: { SITE_HOSTS: VALID }, google: true },
    ];
    for (const { name, env, google } of ENVS) {
      setEnv(env);
      const real = await defaultVoxAuthPageDeps();
      assert.equal(real.googleOnThisSite, google, `${name}: googleOnThisSite`);
      for (const l of VOX_LOCALES) {
        const html = await renderVox(l, voxDeps(real.googleOnThisSite));
        assertTogether(html, voxCopy(l), google, `vox ${l} ${name}`);
        assertNoOldNotice(html, `vox ${l} ${name}`);
      }
    }
  } finally {
    setEnv(saved as Partial<Record<(typeof KEYS)[number], string>>);
  }
  // Mutants: a line left on with the button off, a line dropped with the button on.
  {
    const off = await renderVox("fr", voxDeps(false));
    assert.throws(() => assertTogether(off + `<p>${esc(voxCopy("fr").hint)}</p>`, voxCopy("fr"), false, "mutant vox line alone"), /Google line/);
    const on = await renderVox("en", voxDeps(true));
    assert.throws(() => assertTogether(on.replace(esc(voxCopy("en").hint), ""), voxCopy("en"), true, "mutant vox no line"), /Google line/);
  }
  console.log("  ✓ vox /connexion fr / en: no button and no line while googleOnThisSite is false (today), both when per host (mutants fail)");
  console.log("login-google-hint: all checks passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

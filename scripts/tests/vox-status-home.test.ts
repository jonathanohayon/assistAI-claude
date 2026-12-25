// Task G: the vox signed-in home, its 404 / error pages and its indexing.
//   1. the 404 triggers (an unknown vox path, a foreign agent id, a foreign
//      ?agent= in the wizard) all throw notFound() INSIDE the vox tree, whose
//      not-found boundary sits next to the vox root layout;
//   2. the 404 and the error page render in the REAL vox shell (header, main,
//      footer, data-site="vox"), fr and en, noindex, links ONLY to vox paths
//      (home, aide, the vox sign-in), never another site's origin; the error
//      page shows no detail of the error, only a retry;
//   3. app/global-error.tsx (shared by every root layout) is site-neutral;
//   4. the empty home: the wizard button only when the wizard is usable,
//      the reason inside the empty state otherwise, numbers closed said so;
//      /compte → /compte/agents;
//   5. indexing: SITE_INDEXABLE (its own switch, not SITES_LIVE) makes the
//      public pages indexable; account / auth / 404 / error stay noindex.
// Mock data only, no DB, no network. Run with:
//   npx tsx scripts/tests/vox-status-home.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import CatchAll from "../../app/vox-site/[locale]/[...rest]/page";
import { generateMetadata as startMeta } from "../../app/vox-site/[locale]/aide/demarrer/page";
import { generateMetadata as helpMeta } from "../../app/vox-site/[locale]/aide/page";
import { generateMetadata as termsMeta } from "../../app/vox-site/[locale]/conditions/page";
import { generateMetadata as privacyMeta } from "../../app/vox-site/[locale]/confidentialite/page";
import { generateMetadata as legalNoticeMeta } from "../../app/vox-site/[locale]/mentions-legales/page";
import AccountHome from "../../app/vox-site/[locale]/compte/page";
import { generateMetadata as agentMeta } from "../../app/vox-site/[locale]/compte/agents/[id]/page";
import { generateMetadata as agentsMeta } from "../../app/vox-site/[locale]/compte/agents/page";
import { generateMetadata as wizardMeta } from "../../app/vox-site/[locale]/compte/agents/nouveau/page";
import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderAgentPage, renderAgentsPage, renderWizardPage } from "../../app/vox-site/[locale]/compte/render";
import { generateMetadata as signInMeta } from "../../app/vox-site/[locale]/connexion/page";
import VoxErrorPage from "../../app/vox-site/[locale]/error";
import { generateMetadata as howMeta } from "../../app/vox-site/[locale]/fonctionnement/page";
import { generateMetadata as signUpMeta } from "../../app/vox-site/[locale]/inscription/page";
import VoxRootLayout, { metadata as layoutMeta } from "../../app/vox-site/[locale]/layout";
import { generateMetadata as forgotMeta } from "../../app/vox-site/[locale]/mot-de-passe-oublie/page";
import VoxNotFoundPage from "../../app/vox-site/[locale]/not-found";
import { generateMetadata as homeMeta } from "../../app/vox-site/[locale]/page";
import { voxPublicPageMetadata } from "../../app/vox-site/[locale]/page-metadata";
import { RESET_PASSWORD_PATH } from "../../lib/password-reset/policy";
import { generateMetadata as pricingMeta } from "../../app/vox-site/[locale]/tarifs/page";
import { generateMetadata as verifyMeta } from "../../app/vox-site/[locale]/verification/page";
import GlobalError from "../../app/global-error";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { siteIndexable, sitesIndexable } from "../../lib/site-indexable";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const params = (locale: string) => Promise.resolve({ locale });
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");
const SECRET = "db-password-mock-7c1e at /srv/app/lib/secret.ts:42";

async function thrown(fn: () => unknown): Promise<string> {
  try {
    await fn();
    return "";
  } catch (e) {
    return String((e as { digest?: string })?.digest ?? e);
  }
}
const is404 = (d: string) => /NEXT_HTTP_ERROR_FALLBACK;404/.test(d);

function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "agent-commandes",
    numberE164: "+33100000000",
    mode: "lead",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
    secretSet: true,
    deletable: true,
    ...over,
  };
}
function pageOf(connectors: ConnectorView[], canAdd: ConnectorsPageView["canAdd"] = { ok: true, price: null }): ConnectorsPageView {
  return { connectors, limits: { max: 5, used: connectors.length, inTrial: false }, canAdd, legacyConversion: { willConvert: false, numberE164: null } };
}
function deps(page: ConnectorsPageView | null, env: Record<string, string | undefined>, admin = false): VoxAccountDeps {
  return { userId: async () => "user-mock", isAdmin: async () => admin, loadPage: async () => page, loadVoiceChoice: async () => null, env };
}
// Prod's switches (the brief): CONNECTORS_WRITE=on, CONNECTOR_NUMBERS=admin, CLIENT_AGENT=all, CAMPAIGN_DISPATCH=dry.
const PROD = { CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "admin", BOOKING_HOURS: "on", CLIENT_AGENT: "all", CAMPAIGN_DISPATCH: "dry" };

const inShell = async (locale: string, child: ReactElement) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, (await VoxRootLayout({ children: child, params: params(locale) })) as ReactElement));
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));

/** Every href of a vox page: a vox path of a vox locale, or an in-page anchor. Nothing absolute, nothing of reception. */
export function foreignHrefs(html: string): string[] {
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
  return hrefs.filter((href) => !(/^\/(fr|en)(\/|#|$)/.test(href) || href.startsWith("#")) || /\/(login|dashboard|signup|admin|connect|sales)(\/|$|\?)/.test(href));
}
function assertVoxShell(html: string, locale: VoxLocale, what: string) {
  assert.match(html, /<html lang="(fr|en)"[^>]*data-site="vox"/, `${what}: the vox root html`);
  assert.ok(html.includes(`<html lang="${locale}"`), `${what}: lang ${locale}`);
  assert.match(html, /<header class="vx-top">[\s\S]*<main id="vx-main">[\s\S]*<\/main><footer class="vx-foot">/, `${what}: header, main, footer of the vox shell`);
  assert.doesNotMatch(html, /--font-inter|--font-calistoga|min-h-full/, `${what}: nothing of reception's shell`);
  assert.doesNotMatch(html, /aitamara|https?:\/\//i, `${what}: no origin, no other site`);
  assert.deepEqual(foreignHrefs(html), [], `${what}: vox links only`);
  assert.match(html, /<meta name="robots" content="noindex, nofollow"\/>/, `${what}: noindex`);
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  // The mutant self-check of the link rule.
  assert.deepEqual(foreignHrefs('<a href="https://aitamara.com/fr">x</a><a href="/fr/login">y</a><a href="/fr/aide">z</a>'), ["https://aitamara.com/fr", "/fr/login"]);

  // ── 1. The 404 triggers, inside the vox tree ──────────────────────────────
  const voxDir = "app/vox-site/[locale]";
  assert.ok(existsSync(path.join(ROOT, voxDir, "layout.tsx")) && existsSync(path.join(ROOT, voxDir, "not-found.tsx")) && existsSync(path.join(ROOT, voxDir, "error.tsx")), "the vox root layout's segment owns its not-found and error boundaries");
  assert.match(read(`${voxDir}/[...rest]/page.tsx`), /notFound\(\)/, "the vox catch-all calls notFound()");
  assert.ok(is404(await thrown(() => CatchAll())), "an unknown vox path → 404");
  for (const l of VOX_LOCALES) {
    const d = deps(pageOf([conn()]), PROD);
    assert.ok(is404(await thrown(() => renderAgentPage(l, "00000000-0000-4000-8000-0000000000ff", d))), `${l}: a foreign agent id → 404`);
    assert.ok(is404(await thrown(() => renderWizardPage(l, d, "00000000-0000-4000-8000-0000000000ff"))), `${l}: a foreign ?agent= → 404`);
  }
  // No vox route sits outside the boundary: every vox page file is under the root layout's segment.
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => (statSync(path.join(dir, n)).isDirectory() ? walk(path.join(dir, n)) : [path.join(dir, n)]));
  for (const f of walk(path.join(ROOT, "app/vox-site")).filter((f) => /page\.tsx$/.test(f))) assert.ok(f.includes(`${path.sep}vox-site${path.sep}[locale]${path.sep}`), `${f}: under the vox root layout`);
  console.log("  ✓ 404 triggers: unknown path, foreign agent id, foreign ?agent= → notFound() in the vox tree");

  // ── 2. The 404 and the error page in the vox shell ────────────────────────
  for (const l of VOX_LOCALES) {
    const S = VOX_MESSAGES[l].Vox.status;
    const nf = await inShell(l, h(VoxNotFoundPage));
    assertVoxShell(nf, l, `${l} 404`);
    assert.ok(nf.includes(`>${esc(S.notFound.h1)}</h1>`) && nf.includes(`<title>${esc(S.notFound.title)}</title>`), `${l}: 404 heading and title`);
    for (const href of [`/${l}`, `/${l}/aide`, `/${l}/connexion`]) assert.ok(nf.includes(`href="${href}"`), `${l}: 404 links ${href}`);
    assert.equal((nf.match(/<h1/g) ?? []).length, 1, `${l}: 404 has one h1`);

    const err = await inShell(l, h(VoxErrorPage, { error: Object.assign(new Error(SECRET), { digest: "digest-mock-123" }), unstable_retry: () => {} }));
    assertVoxShell(err, l, `${l} error`);
    assert.ok(err.includes(`>${esc(S.error.h1)}</h1>`), `${l}: error heading`);
    assert.match(err, new RegExp(`<button type="button" class="vx-btn[^"]*">${esc(S.error.retry)}</button>`), `${l}: a retry button`);
    assert.ok(!err.includes("db-password") && !err.includes("secret.ts") && !err.includes("digest-mock"), `${l}: no error detail`);
  }
  // The retry calls Next's unstable_retry.
  assert.match(read(`${voxDir}/error.tsx`), /^"use client";/);
  assert.match(read("components/vox/StatusPage.tsx"), /onClick=\{\(\) => retry\(\)\}/);
  assert.match(read(`${voxDir}/error.tsx`), /retry=\{unstable_retry\}/);
  assert.doesNotMatch(read("components/vox/StatusPage.tsx"), /error\.(message|digest|stack)|\{error\}/, "the status pages never print the error");
  console.log("  ✓ 404 and error pages: vox shell, fr/en, noindex, vox links only, no error detail, retry");

  // ── 3. The global error: site-neutral ────────────────────────────────────
  const ge = renderToStaticMarkup(h(GlobalError, { error: Object.assign(new Error(SECRET), { digest: "digest-mock-123" }), unstable_retry: () => {} }));
  assert.match(ge, /^<html[^>]*>(<head>[\s\S]*<\/head>)?<body>/, "global error: its own html and body");
  assert.doesNotMatch(ge, /Tamara|Vox|aitamara|https?:\/\/|db-password|digest-mock|class=/i, "global error: no brand, no origin, no detail, no site's styles");
  assert.deepEqual([...ge.matchAll(/href="([^"]*)"/g)].map((m) => m[1]), ["/"], "global error: one link, to the current host's home");
  assert.match(ge, /<meta name="robots" content="noindex, nofollow"\/>/);
  assert.match(ge, /<button type="button">/);
  // VP 03/12: Hebrew too (reception has Hebrew users), every Hebrew element right-to-left.
  for (const he of ["לא ניתן היה להציג את הדף.", "נסו שוב", "דף הבית"]) {
    assert.ok(ge.includes(he), `global error: Hebrew "${he}"`);
  }
  const heEls = [...ge.matchAll(/<[a-z0-9]+ lang="he"([^>]*)>/g)];
  assert.equal(heEls.length, 3, "global error: three Hebrew elements");
  for (const m of heEls) assert.match(m[1], /dir="rtl"/, "global error: every Hebrew element is dir=rtl");
  assert.doesNotMatch(ge, /תמרה/, "global error: never the Hebrew spelling of the brand");
  console.log("  ✓ global error: site-neutral, own html, no detail, noindex");

  // ── 4. The empty home ─────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const E = VOX_MESSAGES[l].Vox.account.agents;
    assert.equal(await thrown(() => AccountHome({ params: params(l) })).then((d) => d.split(";").slice(0, 3).join(";")), `NEXT_REDIRECT;replace;/${l}/compte/agents`, `${l}: /compte → /compte/agents`);
    const cases: { name: string; env: Record<string, string | undefined>; admin?: boolean; canAdd?: ConnectorsPageView["canAdd"]; button: boolean; body: string; line?: string }[] = [
      // Prod: writes on, numbers for admins only → a customer gets the wizard, told numbers open soon.
      { name: "prod customer", env: PROD, button: true, body: E.empty.bodyNoNumbers },
      { name: "prod admin", env: PROD, admin: true, button: true, body: E.empty.body },
      { name: "numbers dry", env: { ...PROD, CONNECTOR_NUMBERS: "dry" }, button: true, body: E.empty.body },
      { name: "numbers unset", env: { ...PROD, CONNECTOR_NUMBERS: undefined }, button: true, body: E.empty.bodyNoNumbers },
      { name: "write unset", env: { ...PROD, CONNECTORS_WRITE: undefined }, button: false, body: E.empty.bodyClosed, line: "soon" },
      { name: "client agent off", env: { ...PROD, CLIENT_AGENT: undefined }, button: false, body: E.empty.bodyClosed, line: "soon" },
      { name: "trial", env: PROD, canAdd: { ok: false, reason: "trial_limit" }, button: false, body: E.empty.bodyClosed, line: "trial" },
      { name: "max", env: PROD, canAdd: { ok: false, reason: "max_reached" }, button: false, body: E.empty.bodyClosed, line: "max" },
      { name: "orders closed", env: PROD, canAdd: { ok: false, reason: "orders_closed" }, button: false, body: E.empty.bodyClosed, line: "soon" },
    ];
    for (const c of cases) {
      const html = wrap(l, await renderAgentsPage(l, deps(pageOf([], c.canAdd), c.env, c.admin)));
      const what = `${l} ${c.name}`;
      const empty = html.slice(html.indexOf('class="vx-empty"'));
      assert.ok(html.includes('class="vx-empty"'), `${what}: the empty state`);
      // The button, and the demo line's link beside it (25/12): both or neither.
      assert.equal((html.match(/\/compte\/agents\/nouveau/g) ?? []).length, c.button ? 2 : 0, `${what}: wizard links only when usable`);
      assert.equal(empty.includes("data-start-demo"), c.button, `${what}: the demo line only with the button`);
      assert.ok(empty.includes(`<p>${esc(c.body)}</p>`), `${what}: the sentence for this state`);
      for (const other of [E.empty.body, E.empty.bodyNoNumbers, E.empty.bodyClosed].filter((s) => s !== c.body)) assert.ok(!html.includes(esc(other)), `${what}: not another state's sentence`);
      assert.ok(empty.includes(`href="/${l}/aide"`), `${what}: help link`);
      // The reason line (or the price line next to the button) is INSIDE the empty state, once.
      assert.equal((html.match(/data-add="/g) ?? []).length, 1, `${what}: one add line`);
      assert.match(html, /class="vx-empty__action">[\s\S]*data-add="/, `${what}: the add line inside the empty state`);
      if (c.line) assert.ok(empty.includes(`data-add="${c.line}"`), `${what}: ${c.line} line`);
      assert.ok(!/<button[^>]*disabled/.test(html), `${what}: no dead button`);
    }
  }
  // The switch is read on the server; the client list gets a boolean.
  assert.doesNotMatch(read("components/vox/AgentList.tsx"), /CONNECTOR_NUMBERS|numbers-switch|process\.env/);
  console.log("  ✓ empty home: wizard only when usable, the reason inside, numbers closed said; /compte → agents");

  // ── 5. Indexing: SITE_INDEXABLE, its own switch ─────────────────────────
  assert.deepEqual([...sitesIndexable(" VOX , leads,junk")].sort(), ["leads", "vox"]);
  for (const junk of [undefined, "", "yes", "1", "true", "*", "all", "vox-site", "voxx", "reception", "on"]) assert.equal(siteIndexable("vox", { SITE_INDEXABLE: junk }), false, `SITE_INDEXABLE=${junk} → vox not indexable`);
  assert.equal(siteIndexable("vox", { SITE_INDEXABLE: "vox" }), true);
  assert.equal(siteIndexable("vox", { SITES_LIVE: "vox", SITE_HOSTS: "reception=localhost;vox=vox.localhost" }), false, "SITES_LIVE never makes a site indexable");
  const NOINDEX = { index: false, follow: false };
  // The reset page's folder comes from RESET_PASSWORD_PATH (SITE7: the path is written in policy.ts only).
  const { generateMetadata: resetMeta } = (await import(
    path.join(ROOT, "app", "vox-site", "[locale]", RESET_PASSWORD_PATH.vox("fr").split("/")[2], "page")
  )) as { generateMetadata: (p: { params: Promise<{ locale: string }> }) => Promise<{ robots?: unknown }> };
  // The legal pages carry their real text (07/12, lib/vox-legal-config.ts): public pages
  // (vox-legal.test.ts covers the placeholder case, noindex always).
  const PUBLIC = { home: homeMeta, how: howMeta, pricing: pricingMeta, help: helpMeta, start: startMeta, legal: legalNoticeMeta, privacy: privacyMeta, terms: termsMeta };
  const PRIVATE = {
    agents: agentsMeta,
    wizard: wizardMeta,
    agent: (p: { params: Promise<{ locale: string }> }) => agentMeta({ params: p.params.then((x) => ({ ...x, id: "x" })) }),
    signIn: signInMeta,
    signUp: signUpMeta,
    forgot: forgotMeta,
    reset: resetMeta,
    verify: verifyMeta,
  } as Record<string, (p: { params: Promise<{ locale: string }> }) => Promise<{ robots?: unknown }>>;
  const saved = { SITE_INDEXABLE: process.env.SITE_INDEXABLE, SITES_LIVE: process.env.SITES_LIVE, SITE_HOSTS: process.env.SITE_HOSTS };
  const states: [Record<string, string | undefined>, boolean][] = [
    [{ SITES_LIVE: "vox", SITE_HOSTS: "reception=localhost;vox=vox.localhost", SITE_INDEXABLE: undefined }, false],
    [{ SITES_LIVE: undefined, SITE_HOSTS: undefined, SITE_INDEXABLE: undefined }, false],
    [{ SITE_INDEXABLE: "leads" }, false],
    [{ SITE_INDEXABLE: "yes" }, false],
    [{ SITE_INDEXABLE: "vox" }, true],
    [{ SITES_LIVE: undefined, SITE_INDEXABLE: "reception, vox" }, true],
  ];
  for (const [env, indexable] of states) {
    for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    for (const l of VOX_LOCALES) {
      for (const [name, meta] of Object.entries(PUBLIC)) {
        const m = await meta({ params: params(l) });
        assert.deepEqual(m.robots, indexable ? { index: true, follow: true } : NOINDEX, `${JSON.stringify(env)} ${l} ${name}`);
        assert.ok(m.title && !("alternates" in m) && !("metadataBase" in m), `${name}: no canonical without a vox origin (SITE_HOSTS has no vox host here; vox-hreflang.test.ts covers it), no metadataBase`);
      }
      for (const [name, meta] of Object.entries(PRIVATE)) assert.deepEqual((await meta({ params: params(l) })).robots, NOINDEX, `${JSON.stringify(env)} ${l} ${name}: noindex always`);
      // 404 and error pages: noindex in their own markup, whatever the switch.
      for (const el of [h(VoxNotFoundPage), h(VoxErrorPage, { error: new Error("x"), unstable_retry: () => {} })]) assert.match(await inShell(l, el), /<meta name="robots" content="noindex, nofollow"\/>/);
    }
    assert.deepEqual(layoutMeta.robots, NOINDEX, "the layout's default stays noindex");
  }
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  assert.deepEqual(voxPublicPageMetadata("home", "t", "d", { SITE_INDEXABLE: "vox" }).robots, { index: true, follow: true });
  // Read on the server only: no client file names the switch or its reader.
  const clientFiles = walk(path.join(ROOT, "components")).concat(walk(path.join(ROOT, "app"))).filter((f) => /\.tsx?$/.test(f) && /^["']use client["'];/.test(readFileSync(f, "utf8")));
  assert.ok(clientFiles.length > 10);
  for (const f of clientFiles) assert.doesNotMatch(readFileSync(f, "utf8"), /SITE_INDEXABLE|site-indexable|page-metadata/, `${f}: no indexing read on the client`);
  console.log("  ✓ indexing: SITE_INDEXABLE only, public pages only; account/auth/404/error noindex always; junk → noindex");

  console.log("vox-status-home: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

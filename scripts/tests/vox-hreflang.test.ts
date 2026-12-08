// Each INDEXABLE vox page names its canonical URL and its hreflang
// alternates (fr / en + x-default), read from the vox sitemap's own entries
// (app/vox-site/sitemap-source.ts voxPageAlternates): the canonical and every
// alternate EQUAL the sitemap's URL for that page × locale. A noindex page
// (account, auth, a legal placeholder, every page while SITE_INDEXABLE does
// not name vox) gets none. Reception (app/[locale]) is unchanged.
// Mock hosts only.
// Run with:  npx tsx scripts/tests/vox-hreflang.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { SITE_HEADER } from "../../lib/site-from-headers";
import { REPO_ROOT, scanSources } from "./helpers/source-scan";
import { setRequestHeaders } from "./lib/site-render-harness";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const VOX_HOST = "vox.hreflang.example.com";
const HOSTS = `reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=${VOX_HOST}`;
const ORIGIN = `https://${VOX_HOST}`;
const ENV = { SITE_HOSTS: HOSTS, SITE_INDEXABLE: "vox" };

type Env = Record<string, string | undefined>;
type Meta = { robots?: unknown; alternates?: { canonical?: unknown; languages?: Record<string, unknown> } | null; title?: unknown };
type GenMeta = (p: { params: Promise<{ locale: string }> }) => Promise<Meta>;

function setEnv(env: Env) {
  for (const k of ["SITE_HOSTS", "SITE_INDEXABLE", "SITES_LIVE"]) {
    const v = env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

const params = (locale: string) => ({ params: Promise.resolve({ locale }) });

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const { VOX_PUBLIC_PAGES, voxPublicPageMetadata } = await import("../../app/vox-site/[locale]/page-metadata");
  const { voxSitemapEntries, voxPageAlternates } = await import("../../app/vox-site/sitemap-source");
  const { withVoxAlternates } = await import("../../app/vox-site/[locale]/indexed-metadata");
  const { voxLegalMetadata } = await import("../../app/vox-site/[locale]/legal-page");
  const { voxHref } = await import("../../components/vox/routes");
  const { VOX_DEFAULT_LOCALE, VOX_LOCALES } = await import("../../components/vox/locales");
  const { VOX_LEGAL, VOX_LEGAL_PAGES } = await import("../../content/vox-legal");
  type Locale = (typeof VOX_LOCALES)[number];
  type Content = typeof VOX_LEGAL;

  const PAGE_META: Record<string, GenMeta> = {
    home: (await import("../../app/vox-site/[locale]/page")).generateMetadata,
    how: (await import("../../app/vox-site/[locale]/fonctionnement/page")).generateMetadata,
    pricing: (await import("../../app/vox-site/[locale]/tarifs/page")).generateMetadata,
    help: (await import("../../app/vox-site/[locale]/aide/page")).generateMetadata,
    start: (await import("../../app/vox-site/[locale]/aide/demarrer/page")).generateMetadata,
    legal: (await import("../../app/vox-site/[locale]/mentions-legales/page")).generateMetadata,
    privacy: (await import("../../app/vox-site/[locale]/confidentialite/page")).generateMetadata,
    terms: (await import("../../app/vox-site/[locale]/conditions/page")).generateMetadata,
  };
  const PRIVATE_META: Record<string, GenMeta> = {
    signIn: (await import("../../app/vox-site/[locale]/connexion/page")).generateMetadata,
    signUp: (await import("../../app/vox-site/[locale]/inscription/page")).generateMetadata,
    forgot: (await import("../../app/vox-site/[locale]/mot-de-passe-oublie/page")).generateMetadata,
    verify: (await import("../../app/vox-site/[locale]/verification/page")).generateMetadata,
    agents: (await import("../../app/vox-site/[locale]/compte/agents/page")).generateMetadata,
    wizard: (await import("../../app/vox-site/[locale]/compte/agents/nouveau/page")).generateMetadata,
    calls: (await import("../../app/vox-site/[locale]/compte/appels/page")).generateMetadata,
    billing: (await import("../../app/vox-site/[locale]/compte/facturation/page")).generateMetadata,
    settings: (await import("../../app/vox-site/[locale]/compte/parametres/page")).generateMetadata,
  };
  assert.deepEqual(
    Object.keys(PAGE_META).sort(),
    [...VOX_PUBLIC_PAGES, ...VOX_LEGAL_PAGES].sort(),
    "every public + legal page is checked here (a page added to VOX_PUBLIC_PAGES needs its line)",
  );

  // The sitemap's own URLs, and the URL it gives a page × locale (or undefined).
  const sitemapUrls = (env: Env = ENV, content: Content = VOX_LEGAL) => new Set(voxSitemapEntries("vox", env, content).map((e) => e.url));
  const sitemapUrlOf = (urls: Set<string>, page: string, locale: Locale) => {
    const url = `${ORIGIN}${voxHref(locale, page as Parameters<typeof voxHref>[1])}`;
    return urls.has(url) ? url : undefined;
  };
  // The alternates a page × locale must carry, built from the sitemap's output only.
  const expectedAlternates = (urls: Set<string>, page: string, locale: Locale) => {
    const canonical = sitemapUrlOf(urls, page, locale);
    if (!canonical) return undefined;
    const languages: Record<string, string> = {};
    for (const l of VOX_LOCALES) {
      const u = sitemapUrlOf(urls, page, l);
      if (u) languages[l] = u;
    }
    if (languages[VOX_DEFAULT_LOCALE]) languages["x-default"] = languages[VOX_DEFAULT_LOCALE];
    return { canonical, languages };
  };

  // 1. Every indexable page × locale (through its REAL generateMetadata):
  // canonical = its sitemap URL; languages = the sitemap URLs of its locales
  // (itself included) + x-default = the default locale's version.
  setEnv(ENV);
  const urls = sitemapUrls();
  assert.ok(urls.size >= VOX_LOCALES.length * VOX_PUBLIC_PAGES.length, "the sitemap lists the public pages");
  const canonicals = new Set<string>();
  for (const [page, gen] of Object.entries(PAGE_META)) {
    for (const locale of VOX_LOCALES) {
      const m = await gen(params(locale));
      const want = expectedAlternates(urls, page, locale);
      if (!want) {
        assert.ok(!m.alternates, `${page} ${locale}: not in the sitemap → no alternates`);
        continue;
      }
      assert.deepEqual(m.robots, { index: true, follow: true }, `${page} ${locale}: indexable`);
      assert.deepEqual(m.alternates, want, `${page} ${locale}: canonical + alternates = the sitemap's URLs`);
      assert.equal(m.alternates!.languages![locale], m.alternates!.canonical, `${page} ${locale}: its own hreflang = its canonical`);
      for (const u of Object.values(m.alternates!.languages!)) assert.ok(urls.has(u as string), `${page} ${locale}: ${u} is a sitemap URL`);
      assert.equal(new URL(m.alternates!.canonical as string).origin, ORIGIN, `${page} ${locale}: absolute on the vox origin`);
      canonicals.add(m.alternates!.canonical as string);
    }
  }
  assert.deepEqual([...canonicals].sort(), [...urls].sort(), "the canonicals of the pages ARE the sitemap (one each, none missing)");
  assert.deepEqual((await PAGE_META.home(params("en"))).alternates, {
    canonical: `${ORIGIN}/en`,
    languages: { fr: `${ORIGIN}/fr`, en: `${ORIGIN}/en`, "x-default": `${ORIGIN}/fr` },
  }, "sample: the home in English");
  assert.deepEqual((await PAGE_META.pricing(params("fr"))).alternates?.languages, {
    fr: `${ORIGIN}/fr/tarifs`,
    en: `${ORIGIN}/en/tarifs`,
    "x-default": `${ORIGIN}/fr/tarifs`,
  }, "sample: tarifs");
  console.log("ok: every indexable page × locale: canonical + alternates = its sitemap URLs (x-default = the default locale's)");

  // x-default = where the REAL proxy sends a vox URL without a vox locale:
  // the unprefixed home (in a language vox does not speak) and a /he path.
  {
    const { NextRequest } = await import("next/server");
    const { getRedirectUrl } = await import("next/experimental/testing/server");
    const proxy = (await import("../../proxy")).default;
    setEnv({ SITE_HOSTS: HOSTS });
    const landing = async (path: string) => {
      const res = await proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host: VOX_HOST, "accept-language": "de" } }));
      const to = getRedirectUrl(res);
      assert.ok(to, `${path}: redirected`);
      return new URL(to).pathname;
    };
    assert.equal(await landing("/"), `/${VOX_DEFAULT_LOCALE}`, "unprefixed vox home → the shared default locale");
    assert.equal(await landing("/he/tarifs"), `/${VOX_DEFAULT_LOCALE}/tarifs`, "vox /he → the shared default locale");
  }
  console.log("ok: x-default = the locale the real proxy lands a locale-less vox URL on");

  // 2. Noindex pages (account, auth): no alternates, whatever the switch.
  for (const env of [ENV, { SITE_HOSTS: HOSTS }]) {
    setEnv(env);
    for (const locale of VOX_LOCALES) {
      for (const [name, gen] of Object.entries(PRIVATE_META)) {
        const m = await gen(params(locale));
        assert.deepEqual(m.robots, { index: false, follow: false }, `${name} ${locale}: noindex`);
        assert.ok(!("alternates" in m), `${name} ${locale}: no canonical / alternates`);
      }
    }
  }
  // A noindex metadata never gains alternates, even for a listed page.
  assert.equal(withVoxAlternates({ title: "t", robots: { index: false, follow: false } }, "home", "fr", ENV).alternates, undefined, "noindex meta: untouched");
  console.log("ok: account / auth pages: no alternates");

  // 3. SITE_INDEXABLE not naming vox → no alternates anywhere; no vox origin → none either.
  for (const env of [
    { SITE_HOSTS: HOSTS, SITE_INDEXABLE: undefined },
    { SITE_HOSTS: HOSTS, SITE_INDEXABLE: "" },
    { SITE_HOSTS: HOSTS, SITE_INDEXABLE: "reception" },
    { SITE_HOSTS: HOSTS, SITE_INDEXABLE: "leads" },
    { SITE_HOSTS: HOSTS, SITE_INDEXABLE: "junk" },
    { SITE_HOSTS: undefined, SITE_INDEXABLE: "vox" },
    { SITE_HOSTS: "reception=aitamara.example.com", SITE_INDEXABLE: "vox" },
  ] as Env[]) {
    setEnv(env);
    assert.equal(sitemapUrls(env).size, 0, `${JSON.stringify(env)}: empty sitemap`);
    for (const locale of VOX_LOCALES) {
      for (const [page, gen] of Object.entries(PAGE_META)) {
        assert.ok(!("alternates" in (await gen(params(locale)))), `${JSON.stringify(env)} ${page} ${locale}: no alternates`);
        assert.equal(voxPageAlternates(page as never, locale, env), null);
      }
    }
  }
  console.log("ok: SITE_INDEXABLE not naming vox (or no vox origin) → no alternates anywhere");

  // 4. A legal page offers an alternate only in the locales where its text exists.
  const text = { sections: [{ paragraphs: ["Mock text."] }] };
  const none = Object.fromEntries(VOX_LEGAL_PAGES.map((p) => [p, { fr: null, en: null }])) as unknown as Content;
  const frTermsOnly = { ...none, terms: { fr: text, en: null } } as unknown as Content;
  const enTermsOnly = { ...none, terms: { fr: null, en: text } } as unknown as Content;
  const legalAlt = (content: Content, locale: Locale) => withVoxAlternates(voxLegalMetadata("terms", locale, content, ENV), "terms", locale, ENV, content).alternates;
  assert.deepEqual(legalAlt(frTermsOnly, "fr"), { canonical: `${ORIGIN}/fr/conditions`, languages: { fr: `${ORIGIN}/fr/conditions`, "x-default": `${ORIGIN}/fr/conditions` } }, "fr only: no en alternate");
  assert.equal(legalAlt(frTermsOnly, "en"), undefined, "fr only: the en placeholder (noindex) has none");
  assert.deepEqual(legalAlt(enTermsOnly, "en"), { canonical: `${ORIGIN}/en/conditions`, languages: { en: `${ORIGIN}/en/conditions` } }, "en only: no fr, no x-default");
  assert.equal(legalAlt(enTermsOnly, "fr"), undefined, "en only: the fr placeholder has none");
  for (const [content, locale] of [[frTermsOnly, "fr"], [enTermsOnly, "en"]] as [Content, Locale][]) {
    const u = sitemapUrls(ENV, content);
    assert.deepEqual(legalAlt(content, locale), expectedAlternates(u, "terms", locale), `terms ${locale}: = the sitemap's for that content`);
  }
  for (const locale of VOX_LOCALES) assert.equal(withVoxAlternates(voxLegalMetadata("privacy", locale, none, ENV), "privacy", locale, ENV, none).alternates, undefined, `privacy ${locale}: no text → none`);
  console.log("ok: a legal page's alternates follow its text per locale");

  // 5. A mutant: a page added to VOX_PUBLIC_PAGES shows up in the sitemap AND the alternates.
  setEnv(ENV);
  const list = VOX_PUBLIC_PAGES as unknown as string[];
  list.push("verify");
  try {
    const u = sitemapUrls();
    assert.ok(u.has(`${ORIGIN}/fr/verification`) && u.has(`${ORIGIN}/en/verification`), "mutant: in the sitemap");
    for (const locale of VOX_LOCALES) {
      const m = withVoxAlternates(voxPublicPageMetadata("verify" as never, "t", "d", ENV), "verify" as never, locale, ENV);
      const canonical = (m.alternates as Meta["alternates"])?.canonical;
      assert.deepEqual(m.alternates, expectedAlternates(u, "verify", locale), `mutant ${locale}: alternates = its sitemap URLs`);
      assert.equal(canonical, `${ORIGIN}/${locale}/verification`);
    }
  } finally {
    list.pop();
  }
  assert.ok(!sitemapUrls().has(`${ORIGIN}/fr/verification`), "list restored");
  assert.equal(voxPageAlternates("verify" as never, "fr", ENV), null, "list restored: no alternates");
  console.log("ok: a mutant page shows up in both the sitemap and the alternates");

  // 6. Reception unchanged: its public pages' metadata does not move with the
  // vox switches, carries no canonical / alternates, and no reception file
  // reaches the vox alternates code.
  setRequestHeaders({ [SITE_HEADER]: "reception" });
  const RECEPTION: Record<string, GenMeta> = {
    // The home and every page without its own metadata take the root layout's.
    layout: (await import("../../app/[locale]/layout")).generateMetadata as GenMeta,
    sales: (await import("../../app/[locale]/sales/page")).generateMetadata as GenMeta,
    connect: (await import("../../app/[locale]/connect/page")).generateMetadata as GenMeta,
    agentAddressHelp: (await import("../../app/[locale]/agent-address-help/page")).generateMetadata as GenMeta,
    forgotPassword: (await import("../../app/[locale]/forgot-password/page")).generateMetadata as GenMeta,
  };
  for (const locale of ["fr", "en", "he"]) {
    for (const [name, gen] of Object.entries(RECEPTION)) {
      setEnv({});
      const before = JSON.stringify(await gen(params(locale)));
      assert.ok(before.length > 10 && /title/.test(before), `reception ${name} ${locale}: metadata read`);
      setEnv({ ...ENV, SITES_LIVE: "vox" });
      const after = JSON.stringify(await gen(params(locale)));
      assert.equal(after, before, `reception ${name} ${locale}: byte-identical under the vox switches`);
      assert.doesNotMatch(after, /alternates|canonical|hreflang/, `reception ${name} ${locale}: no alternates`);
    }
  }
  const scan = scanSources(["app/[locale]", "app/_root"], { ext: /\.tsx?$/ });
  assert.ok(scan.files.length > 20, "the reception tree was read");
  const resolveImport = (from: string, spec: string): string | null => {
    const base = spec.startsWith("@/") ? join(REPO_ROOT, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
    if (!base) return null;
    for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) if (existsSync(c) && /\.tsx?$/.test(c)) return c;
    return null;
  };
  const seen = new Set<string>();
  const queue = scan.files.map((f) => join(REPO_ROOT, f));
  while (queue.length) {
    const f = queue.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const m of readFileSync(f, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
      const r = resolveImport(f, m[1]);
      if (r) queue.push(r);
    }
  }
  const reached = [...seen].map((f) => relative(REPO_ROOT, f));
  assert.ok(reached.length > scan.files.length, "the walk followed imports");
  for (const target of ["app/vox-site/[locale]/indexed-metadata.ts", "app/vox-site/sitemap-source.ts"]) {
    assert.ok(!reached.includes(target), `no reception file reaches ${target}`);
  }
  for (const f of reached.filter((p) => p.startsWith("app/[locale]/") || p.startsWith("app/_root/"))) {
    assert.doesNotMatch(readFileSync(join(REPO_ROOT, f), "utf8"), /\balternates\s*:|withVoxAlternates|voxPageAlternates/, `${f}: no alternates`);
  }
  console.log("ok: reception metadata unchanged (no alternates, untouched by the vox switches, no import of the vox alternates)");

  setEnv({});
  console.log("vox-hreflang: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

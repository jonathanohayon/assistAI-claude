// H: the leads site shell (app/leads-site), inert.
//   - the leads root layout, landing and sign-in TODO render ONLY with the
//     leads site header and a leads locale (fr, he, en); 404 otherwise,
//     metadata included (no title leaks into a 404);
//   - <html data-site="leads">, noindex, its own shell, nothing of today's
//     shell nor of the vox shell;
//   - the landing skeleton: one h1, one lede, one sign-in link; no figure,
//     no price, no superlative;
//   - source guards (scripts/tests/lib/leads-guards.ts): imports, hex only in
//     leads.css, logical properties, ld- classes, never naming the other
//     sites; Tailwind scoping of leads.css; only the leads layout imports it;
//     today's shell and the vox tree know nothing of leads;
//   - each guard is shown to fail on a mutant.
// Mock data only. Run with:  npx tsx scripts/tests/leads-shell.test.ts
import { setRequestHeaders } from "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import LeadsSignIn, { generateMetadata as leadsSignInMetadata } from "../../app/leads-site/[locale]/connexion/page";
import LeadsRootLayout, { metadata as leadsLayoutMetadata } from "../../app/leads-site/[locale]/layout";
import LeadsHome, { generateMetadata as leadsHomeMetadata } from "../../app/leads-site/[locale]/page";
import { LEADS_MESSAGES } from "../../components/leads/i18n";
import { LEADS_LOCALES } from "../../components/leads/locales";
import { SITE_HEADER } from "../../lib/site-from-headers";
import {
  leadsHexOffenders,
  leadsImportOffenders,
  leadsNamesOtherSite,
  leadsPhysicalOffenders,
  leadsSources,
  leadsUnscopedClassOffenders,
} from "./lib/leads-guards";
import { voxSources } from "./lib/vox-import-guard";

const ROOT = path.resolve(__dirname, "..", "..");
const at = (rel: string) => path.join(ROOT, rel);
const CSS_PATH = at("app/leads-site/leads.css");
const css = readFileSync(CSS_PATH, "utf8");
const child = createElement("p", null, "child");
const params = (locale: string) => Promise.resolve({ locale });

async function isNotFound(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (e) {
    const digest = (e as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;404")) return true;
    throw e;
  }
}

function flatKeys(o: unknown, prefix = ""): string[] {
  if (typeof o !== "object" || o === null) return [prefix];
  return Object.entries(o).flatMap(([k, v]) => flatKeys(v, prefix ? `${prefix}.${k}` : k));
}
function flatValues(o: unknown): string[] {
  if (typeof o === "string") return [o];
  if (typeof o !== "object" || o === null) return [];
  return Object.values(o).flatMap(flatValues);
}

(async () => {
  // ── 1. 404 unless the site header says leads ──────────────────────────────
  const pages = [
    ["layout", (l: string) => LeadsRootLayout({ children: child, params: params(l) })],
    ["home", (l: string) => LeadsHome({ params: params(l) })],
    ["home metadata", (l: string) => leadsHomeMetadata({ params: params(l) })],
    ["sign-in", (l: string) => LeadsSignIn({ params: params(l) })],
    ["sign-in metadata", (l: string) => leadsSignInMetadata({ params: params(l) })],
  ] as const;
  const offSite = [{}, { [SITE_HEADER]: "reception" }, { [SITE_HEADER]: "vox" }, { [SITE_HEADER]: "junk" }, { [SITE_HEADER]: "LEADS" }, { "x-site": "leads" }];
  for (const header of offSite as Record<string, string>[]) {
    setRequestHeaders(header);
    for (const locale of ["fr", "he", "en", "xx"]) {
      for (const [name, run] of pages) assert.ok(await isNotFound(() => run(locale)), `${name} 404 ${JSON.stringify(header)} ${locale}`);
    }
  }
  setRequestHeaders({ [SITE_HEADER]: "leads" });
  for (const locale of ["xx", "", "FR", "fr-FR", "de"]) {
    for (const [name, run] of pages) assert.ok(await isNotFound(() => run(locale)), `${name} 404 on leads for ${JSON.stringify(locale)}`);
  }

  // ── 2. On the leads site: its own shell, noindex ──────────────────────────
  const render = async (locale: string, page: ReactElement) =>
    renderToStaticMarkup((await LeadsRootLayout({ children: page, params: params(locale) })) as ReactElement);
  assert.deepEqual([...LEADS_LOCALES], ["fr", "he", "en"]);
  for (const locale of LEADS_LOCALES) {
    const dir = locale === "he" ? "rtl" : "ltr";
    const home = await render(locale, (await LeadsHome({ params: params(locale) })) as ReactElement);
    assert.match(home, new RegExp(`^<html lang="${locale}" dir="${dir}" data-site="leads"><head></head><body><a class="ld-skip" href="#ld-main">`), `leads root ${locale}`);
    assert.match(home, /<header class="ld-top">[\s\S]*<\/header><main id="ld-main">[\s\S]*<\/main><\/body><\/html>$/, `leads shell ${locale}`);
    assert.doesNotMatch(home, /--font-|min-h-full|vx-|data-site="(reception|vox)"/, `nothing of today's or the vox shell ${locale}`);
    // Landing skeleton: exactly one h1, one lede, a sign-in link.
    assert.equal(home.match(/<h1\b/g)?.length, 1, `one h1 ${locale}`);
    assert.equal(home.match(/class="ld-lede"/g)?.length, 1, `one lede ${locale}`);
    assert.match(home, new RegExp(`<a class="ld-btn" href="/${locale}/connexion">`), `sign-in link ${locale}`);
    assert.doesNotMatch(home, /MISSING_MESSAGE|Leads\.(home|shell|meta)\./);
    // Sign-in: the TODO page, no form.
    const signIn = await render(locale, (await LeadsSignIn({ params: params(locale) })) as ReactElement);
    assert.ok(signIn.includes(LEADS_MESSAGES[locale].Leads.login.soon), `sign-in TODO ${locale}`);
    assert.doesNotMatch(signIn, /<form|<input|password/i, `no form yet ${locale}`);
    assert.match(signIn, new RegExp(`<a class="ld-link" href="/${locale}">`));
    // Metadata: own title, noindex.
    for (const m of [await leadsHomeMetadata({ params: params(locale) }), await leadsSignInMetadata({ params: params(locale) })]) {
      assert.deepEqual(m.robots, { index: false, follow: false });
      assert.ok(typeof m.title === "string" && m.title.length > 0);
    }
  }
  const fr = await render("fr", (await LeadsHome({ params: params("fr") })) as ReactElement);
  assert.match(fr, /<h1 class="ld-h1">Centre d&#x27;appels<\/h1>/);
  assert.ok(fr.includes("La connexion") === false, "the landing is not the TODO page");
  assert.ok((await render("fr", (await LeadsSignIn({ params: params("fr") })) as ReactElement)).includes("La connexion arrive bientôt."));
  assert.deepEqual(leadsLayoutMetadata, { robots: { index: false, follow: false } }, "the layout's metadata is noindex only");

  // ── 3. Copy: fr / he / en, same keys, no figure, no price, no superlative ─
  assert.deepEqual(readdirSync(at("messages/leads")).sort(), ["en.json", "fr.json", "he.json"]);
  for (const l of LEADS_LOCALES) {
    assert.deepEqual(flatKeys(LEADS_MESSAGES[l]).sort(), flatKeys(LEADS_MESSAGES.fr).sort(), `${l}: key parity`);
    const all = flatValues(LEADS_MESSAGES[l]).join("\n");
    for (const v of flatValues(LEADS_MESSAGES[l])) assert.ok(v.trim().length > 0, `${l}: empty string`);
    assert.doesNotMatch(all, /\d/, `${l}: no figure`);
    assert.doesNotMatch(all, /[€$₪£%]/, `${l}: no price`);
    assert.doesNotMatch(all, /meilleur|le plus|la plus|révolution|ultra|incroyable|parfait|\bbest\b|fastest|most |revolution|seamless|world-class/i, `${l}: no superlative`);
  }
  // HE brand = Latin "Tamara", never the Hebrew spelling.
  assert.doesNotMatch(JSON.stringify(LEADS_MESSAGES.he), /תמרה/);
  assert.match(JSON.stringify(LEADS_MESSAGES.he), /Tamara/);

  // ── 4. Source guards ─────────────────────────────────────────────────────
  const sources = leadsSources(ROOT);
  assert.ok(sources.length >= 10, "the guards see the leads tree");
  assert.deepEqual(leadsImportOffenders(ROOT, sources), [], "import guard");
  assert.deepEqual(leadsHexOffenders(sources), [], "no hex outside leads.css");
  assert.deepEqual(leadsPhysicalOffenders(sources), [], "logical properties only");
  assert.deepEqual(leadsUnscopedClassOffenders(sources), [], "every class is ld-* or ld:");
  assert.deepEqual(leadsNamesOtherSite(sources), [], "the leads tree never names the other sites");

  // Mutants: each guard fails when it should.
  const lay = at("app/leads-site/[locale]/layout.tsx");
  const page = at("app/leads-site/[locale]/page.tsx");
  for (const spec of ["@/components/vox/Button", "@/components/ui/button", "@/app/[locale]/layout", "../../vox-site/vox.css", "@/i18n/routing", "@/messages/fr.json", "next-intl/server", "next/font/google"]) {
    assert.notDeepEqual(leadsImportOffenders(ROOT, [{ file: page, src: `import x from "${spec}";` }]), [], `mutant import ${spec}`);
  }
  assert.notDeepEqual(leadsImportOffenders(ROOT, [{ file: page, src: `import "../leads.css";` }]), [], "leads.css from a page");
  assert.deepEqual(leadsImportOffenders(ROOT, [{ file: lay, src: `import "../leads.css";\nimport { x } from "@/lib/site-from-headers";` }]), [], "site-neutral lib allowed");
  assert.notDeepEqual(leadsImportOffenders(ROOT, [{ file: CSS_PATH, src: `@import "../globals.css";` }]), [], "css @import");
  assert.notDeepEqual(leadsHexOffenders([{ file: page, src: `const c = "#ff0000";` }]), [], "mutant hex");
  assert.deepEqual(leadsHexOffenders([{ file: CSS_PATH, src: `--x: #ff0000;` }]), [], "hex allowed in leads.css");
  assert.notDeepEqual(leadsPhysicalOffenders([{ file: CSS_PATH, src: `.a { margin-left: 4px; }` }]), [], "mutant left");
  assert.notDeepEqual(leadsPhysicalOffenders([{ file: page, src: `<p className="ld:ml-2" />` }]), [], "mutant ld:ml");
  assert.notDeepEqual(leadsUnscopedClassOffenders([{ file: page, src: `<p className="flex" />` }]), [], "mutant class");
  assert.notDeepEqual(leadsUnscopedClassOffenders([{ file: page, src: `<p className="vx-btn" />` }]), [], "mutant vox class");
  for (const word of ["aitamara.com", "Vox Tamara", "réception", "Reception"]) {
    assert.notDeepEqual(leadsNamesOtherSite([{ file: at("messages/leads/fr.json"), src: `{"a": "${word}"}` }]), [], `mutant names ${word}`);
  }

  // leads.css: Tailwind scoped, empty theme, only the leads layout imports it.
  assert.match(css, /@import "tailwindcss" prefix\(ld\) source\(none\);/, "prefixed, no automatic sources");
  const atSources = [...css.matchAll(/@source\s+"([^"]+)"/g)].map((m) => path.resolve(path.dirname(CSS_PATH), m[1]));
  assert.deepEqual(atSources, [at("app/leads-site"), at("components/leads")], "@source = the leads folders only");
  assert.match(css, /@theme inline \{\s*--\*: initial;\s*\}/, "an empty theme");
  assert.match(css, /placeholder until the leads design/i, "clearly a placeholder");
  const tokens = [...css.matchAll(/^\s*(--[a-z0-9-]+)\s*:/gm)].map((m) => m[1]).filter((t) => t !== "--*");
  assert.ok(tokens.length > 5 && tokens.every((t) => t.startsWith("--ld-")), "tokens are --ld-*");
  const importers = [...sources, ...voxSources(ROOT)].filter((s) => /leads\.css["']/.test(s.src)).map((s) => path.relative(ROOT, s.file));
  assert.deepEqual(importers, [path.join("app", "leads-site", "[locale]", "layout.tsx")], "leads.css importers");
  for (const f of ["app/_root/root-html.tsx", "app/[locale]/layout.tsx", "app/globals.css", "app/vox-site/vox.css", "app/vox-site/[locale]/layout.tsx"]) {
    assert.doesNotMatch(readFileSync(at(f), "utf8"), /leads\.css|components\/leads|messages\/leads|--ld-|leads-site/, `${f} knows nothing of the leads tree`);
  }
  // The vox tree never imports the leads tree.
  for (const s of voxSources(ROOT)) assert.doesNotMatch(s.src, /components\/leads|leads-site|messages\/leads/, `${s.file} imports nothing of leads`);

  console.log("leads-shell: all assertions passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

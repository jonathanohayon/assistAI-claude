// T1: front-end site resolution. currentSite() reads the proxy's
// x-tamara-site header; today's root layouts render <html data-site="reception">
// and nothing else changes; the vox tree (app/vox-site) is its own root layout
// and answers 404 unless the request was resolved to the vox site.
// Mock data only. Run with:  npx tsx scripts/tests/site-resolution.test.ts
import { setRequestHeaders } from "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import PlainRootLayout from "../../app/_root/plain-root-layout";
import LocaleLayout from "../../app/[locale]/layout";
import VoxRootLayout, { metadata as voxLayoutMetadata } from "../../app/vox-site/[locale]/layout";
import VoxHome, { generateMetadata as voxPageMetadata } from "../../app/vox-site/[locale]/page";
import { currentSite, SITE_HEADER, siteFromHeaderValue } from "../../lib/site-from-headers";
import { VOX_ICONS } from "../../lib/vox-icon";
import { voxImportOffenders, voxSources } from "./lib/vox-import-guard";

const ROOT = path.resolve(__dirname, "..", "..");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const code = (rel: string) => strip(readFileSync(path.join(ROOT, rel), "utf8"));
const child = createElement("p", null, "child");
const params = (locale: string) => Promise.resolve({ locale });

/** Resolves to true when `run` throws Next's notFound() (404 fallback). */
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

(async () => {
  // ── currentSite(): the proxy header, validated, "reception" by default ───
  assert.equal(SITE_HEADER, "x-tamara-site");
  setRequestHeaders({});
  assert.equal(await currentSite(), "reception", "absent → reception");
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.equal(await currentSite(), "vox", "vox → vox");
  setRequestHeaders({ [SITE_HEADER]: "leads" });
  assert.equal(await currentSite(), "leads", "leads → leads");
  setRequestHeaders({ [SITE_HEADER]: "reception" });
  assert.equal(await currentSite(), "reception");
  for (const junk of ["junk", "VOX", "Vox", "vox,vox", "reception;vox", "", "null", "__proto__"]) {
    setRequestHeaders({ [SITE_HEADER]: junk });
    assert.equal(await currentSite(), "reception", `junk ${JSON.stringify(junk)} → reception`);
  }
  // Another header carrying "vox" is not the site header.
  setRequestHeaders({ "x-site": "vox", host: "vox.example.test" });
  assert.equal(await currentSite(), "reception");
  assert.equal(siteFromHeaderValue(null), "reception");
  assert.equal(siteFromHeaderValue(undefined), "reception");
  assert.equal(siteFromHeaderValue("vox"), "vox");
  // (Headers trims values, so " vox " only reaches the pure function.)
  assert.equal(siteFromHeaderValue(" vox "), "reception");

  // ── Today's root layouts: main's HTML + data-site="reception", nothing else ─
  // Golden = what app/_root/plain-root-layout.tsx and app/[locale]/layout.tsx
  // rendered on main before T1 (same harness: fake fonts, no css).
  const mainHtml = (lang: string, dir: string) =>
    `<html lang="${lang}" dir="${dir}" class="--font-inter --font-calistoga --font-heebo h-full antialiased">` +
    `<head></head><body class="min-h-full flex flex-col"><p>child</p></body></html>`;
  const withSite = (html: string) => html.replace(' antialiased">', ' antialiased" data-site="reception">');
  // Today's layouts never read the site header: whatever the request says,
  // they render reception (a vox request never reaches them, SITE5 rewrites it).
  for (const header of [{} as Record<string, string>, { [SITE_HEADER]: "vox" }]) {
    setRequestHeaders(header);
    const plain = renderToStaticMarkup(createElement(PlainRootLayout, null, child));
    assert.equal(plain, withSite(mainHtml("fr", "ltr")), "plain root layout");
    assert.equal(plain.replace(' data-site="reception"', ""), mainHtml("fr", "ltr"), "plain: only data-site added");
    for (const [locale, dir] of [["fr", "ltr"], ["he", "rtl"], ["en", "ltr"]] as const) {
      const html = renderToStaticMarkup(
        (await LocaleLayout({ children: child, params: params(locale) })) as ReactElement,
      );
      assert.equal(html, withSite(mainHtml(locale, dir)), `[locale] root layout ${locale}`);
      assert.equal(html.replace(' data-site="reception"', ""), mainHtml(locale, dir), `${locale}: only data-site added`);
    }
  }
  // They stay static: no request-time API, no currentSite() in today's shell.
  for (const f of ["app/_root/root-html.tsx", "app/_root/plain-root-layout.tsx", "app/[locale]/layout.tsx"]) {
    assert.doesNotMatch(code(f), /next\/headers|site-from-headers|currentSite/, `${f} must stay static`);
  }
  assert.match(code("app/_root/plain-root-layout.tsx"), /<RootHtml locale=\{routing\.defaultLocale\} site="reception">/);
  assert.match(code("app/[locale]/layout.tsx"), /<RootHtml locale=\{typedLocale\} site="reception">/);
  // The re-exporting root layouts (admin, dashboard, login, …) still re-export the plain one.
  for (const seg of ["admin", "dashboard", "login", "onboarding", "signup", "verify-email"]) {
    assert.match(
      readFileSync(path.join(ROOT, "app", seg, "layout.tsx"), "utf8"),
      /export \{ default, metadata \} from "\.\.\/_root\/plain-root-layout";/,
      `app/${seg}/layout.tsx`,
    );
  }

  // ── The vox tree: 404 unless the site header says vox ────────────────────
  const renderVox = async (locale: string) =>
    renderToStaticMarkup(
      (await VoxRootLayout({
        children: (await VoxHome({ params: params(locale) })) as ReactElement,
        params: params(locale),
      })) as ReactElement,
    );
  for (const header of [{} as Record<string, string>, { [SITE_HEADER]: "reception" }, { [SITE_HEADER]: "leads" }, { [SITE_HEADER]: "junk" }, { [SITE_HEADER]: "VOX" }]) {
    setRequestHeaders(header);
    for (const locale of ["fr", "en", "he", "xx"]) {
      assert.ok(await isNotFound(() => VoxRootLayout({ children: child, params: params(locale) })), `layout 404 ${JSON.stringify(header)} ${locale}`);
      assert.ok(await isNotFound(() => VoxHome({ params: params(locale) })), `page 404 ${JSON.stringify(header)} ${locale}`);
    }
  }
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const locale of ["fr", "en"]) {
    // V0: the vox shell (its own fonts, header, main, footer) around the home.
    const html = await renderVox(locale);
    assert.match(
      html,
      new RegExp(`^<html lang="${locale}" dir="ltr" data-site="vox" class="--vx-font-display-src --vx-font-mono-src"><head></head><body>`),
      `vox root ${locale}`,
    );
    assert.match(html, /<header class="vx-top">[\s\S]*<main id="vx-main">[\s\S]*<h1 [^>]*>(?:[^<]|<span [^>]*>[^<]+<\/span>)+<\/h1>[\s\S]*<\/main><footer class="vx-foot">/, `vox shell ${locale}`);
    assert.doesNotMatch(html, /--font-inter|--font-calistoga|--font-heebo|min-h-full/, `vox shares nothing with today's shell ${locale}`);
  }
  // fr + en only: he and unknown locales → 404 even on the vox site.
  for (const locale of ["he", "xx", "", "FR", "fr-FR"]) {
    assert.ok(await isNotFound(() => VoxRootLayout({ children: child, params: params(locale) })), `vox layout 404 ${locale}`);
    assert.ok(await isNotFound(() => VoxHome({ params: params(locale) })), `vox page 404 ${locale}`);
  }
  // noindex on both the layout and the placeholder.
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const pageMeta = await voxPageMetadata({ params: params("fr") });
  for (const m of [voxLayoutMetadata, pageMeta]) {
    assert.deepEqual(m.robots, { index: false, follow: false });
  }
  assert.equal(pageMeta.title, "Vox Tamara");
  // The page metadata is guarded too (Next resolves it even when the layout
  // 404s): off the vox site it is a 404, so the title never leaks.
  for (const header of [{} as Record<string, string>, { [SITE_HEADER]: "reception" }]) {
    setRequestHeaders(header);
    assert.ok(await isNotFound(() => voxPageMetadata({ params: params("fr") })), "page metadata 404 off vox");
  }
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.ok(await isNotFound(() => voxPageMetadata({ params: params("he") })), "page metadata 404 for he");
  // The layout's own static metadata carries nothing but noindex and vox's own icon files (no title, no text).
  assert.deepEqual(Object.keys(voxLayoutMetadata), ["robots", "icons"]);
  assert.deepEqual(voxLayoutMetadata.icons, VOX_ICONS);

  // ── Import guard: the vox tree (app/vox-site + components/vox since V0)
  // shares nothing with today's site. Rules: scripts/tests/lib/vox-import-guard.ts.
  const sources = voxSources(ROOT);
  assert.ok(sources.some((s) => s.file.includes(path.join("components", "vox"))), "the guard sees components/vox");
  assert.ok(sources.filter((s) => s.file.includes(path.join("app", "vox-site"))).length >= 4, "the guard sees the vox tree");
  assert.deepEqual(voxImportOffenders(ROOT, sources), [], "the vox tree imports nothing from today's site");

  console.log("site-resolution: all assertions passed");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

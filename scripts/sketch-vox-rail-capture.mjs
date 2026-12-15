#!/usr/bin/env node
// #725 SKETCH ONLY (throwaway branch sketch/vox-left-rail): the VP's static
// captures of the left-rail shell sketch (app/vox-site/[locale]/compte/esquisse).
// Against an ALREADY-STARTED app of this worktree, served with
// SITE_HOSTS=vox=vox.localhost (Chromium resolves *.localhost to loopback).
// No DB, no session: the sketch pages draw a mock account.
//
//   node scripts/sketch-vox-rail-capture.mjs --base http://vox.localhost:<port> --out <dir>
//
// Every shot runs in a fresh context (no remembered rail state). Each page also
// prints whether it scrolls sideways (scrollWidth > innerWidth): « nothing clipped at 390 ».
import { mkdirSync } from "node:fs";
import path from "node:path";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const base = arg("base");
const out = arg("out");
if (!base || !out) {
  console.error("usage: node scripts/sketch-vox-rail-capture.mjs --base http://vox.localhost:<port> --out <dir>");
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const LIST = "/fr/compte/esquisse";
const AGENT = "/fr/compte/esquisse/agent?id=sk-rdv";

const SHOTS = [
  { name: "fr-1280-agents-doc-b", width: 1280, url: `${LIST}?doc=b` },
  { name: "fr-1280-agents-doc-a", width: 1280, url: `${LIST}?doc=a` },
  { name: "fr-1280-agent-doc-b", width: 1280, url: `${AGENT}&doc=b` },
  { name: "fr-1280-agent-doc-a", width: 1280, url: `${AGENT}&doc=a` },
  { name: "fr-1280-agents-icons", width: 1280, url: `${LIST}?doc=b&rail=icons` },
  { name: "fr-390-agents", width: 390, url: `${LIST}?doc=b` },
  { name: "fr-390-agent", width: 390, url: `${AGENT}&doc=b` },
  { name: "fr-390-drawer-doc-b", width: 390, url: `${LIST}?doc=b`, drawer: true },
  { name: "fr-390-drawer-doc-a", width: 390, url: `${LIST}?doc=a`, drawer: true },
];

const { chromium } = await import("playwright-core");
const browser = await chromium.launch({ headless: true, args: ["--disable-gpu", "--force-color-profile=srgb"] });
let failed = 0;
try {
  for (const s of SHOTS) {
    const context = await browser.newContext({ viewport: { width: s.width, height: s.width === 390 ? 844 : 900 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const res = await page.goto(new URL(s.url, base).toString(), { waitUntil: "networkidle" });
    if (!res || !res.ok()) {
      console.error(`${s.name}: HTTP ${res?.status()} on ${s.url} (is the app started with SITE_HOSTS=vox=vox.localhost?)`);
      failed++;
      await context.close();
      continue;
    }
    await page.evaluate(() => document.fonts.ready);
    if (s.drawer) {
      await page.getByRole("button", { name: "Menu", exact: true }).click();
      await page.locator("dialog.vx-app__drawer[open]").waitFor();
    }
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const file = path.join(out, `${s.name}.png`);
    // The dev server's own badge (Next's dev overlay) is not part of the sketch.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.screenshot({ path: file, fullPage: !s.drawer });
    // The rail is sticky (100vh): a full-page shot cuts it after one screen; the viewport shot shows it as a user sees it.
    if (!s.drawer && s.width === 1280) await page.screenshot({ path: file.replace(/\.png$/, "-viewport.png") });
    console.log(`${s.name}: ${file}${sideways > 0 ? `  !! scrolls sideways by ${sideways}px` : ""}`);
    await context.close();
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);

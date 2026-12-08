// The website scan wizard shows OUR sentence for a failed scan: the approved
// rate-limit sentence for a 429 (5 scans per account per hour), the approved
// scan-failed sentence for anything else. Never the response body, an "HTTP 500" or a browser
// message such as "Failed to fetch".
// Run with:  npx tsx scripts/tests/website-scan-errors.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  scanErrorKey,
  scanErrorText,
  scanStreamErrorKey,
  type ScanErrorKey,
} from "../../app/[locale]/dashboard/website-scan-error";

const root = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(root, p), "utf8");

function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve(fn()).then(() => console.log(`  ok - ${name}`));
}

type Locale = "fr" | "en" | "he";
const APPROVED: Record<Locale, string> = {
  fr: "Trop d'analyses d'affilée. Réessayez dans quelques minutes.",
  en: "Too many scans in a row. Try again in a few minutes.",
  he: "יותר מדי סריקות ברצף. נסו שוב בעוד כמה דקות.",
};
const APPROVED_SCAN_FAILED: Record<Locale, string> = {
  fr: "L'analyse n'a pas abouti. Vérifiez l'adresse du site et réessayez.",
  en: "The scan didn't go through. Check the website address and try again.",
  he: "הסריקה לא הושלמה. בדקו את כתובת האתר ונסו שוב.",
};
// errorGeneric is not this change's copy: it keeps its text.
const GENERIC_UNCHANGED: Record<Locale, string> = {
  fr: "Le scan a échoué. Vérifiez l'URL et réessayez.",
  en: "The scan failed. Check the URL and try again.",
  he: "הסריקה נכשלה. בדקו את הכתובת ונסו שוב.",
};

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(root, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) out.push(...sourceFiles(rel));
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(rel);
  }
  return out;
}

const scanMessages = (locale: string) =>
  (JSON.parse(read(`messages/${locale}.json`)) as { WebsiteScan: Record<string, string> }).WebsiteScan;

async function main() {
  // ── Status → sentence key ───────────────────────────────────────────────
  await test("429 -> errorRateLimited", () => assert.equal(scanErrorKey(429), "errorRateLimited"));
  // 200 = an OK answer without a body.
  for (const status of [200, 400, 401, 403, 404, 500, 502, 503, "network"] as const) {
    await test(`${status} -> errorScanFailed`, () => assert.equal(scanErrorKey(status), "errorScanFailed"));
  }

  // ── Stream `error` events: only a known code gets a specific sentence ─────
  await test("stream error: known code rate_limited -> errorRateLimited", () =>
    assert.equal(scanStreamErrorKey("rate_limited"), "errorRateLimited"));
  for (const message of ["Domaine introuvable (DNS).", "URL invalide.", "Échec du scan.", "", undefined, 42]) {
    await test(`stream error: ${JSON.stringify(message)} -> errorScanFailed`, () =>
      assert.equal(scanStreamErrorKey(message), "errorScanFailed"));
  }

  // ── Per locale: the approved sentence, verbatim ─────────────────────────
  for (const locale of ["fr", "en", "he"] as const) {
    await test(`${locale}: WebsiteScan.errorRateLimited is the approved sentence`, () =>
      assert.equal(scanMessages(locale).errorRateLimited, APPROVED[locale]));
    await test(`${locale}: WebsiteScan.errorScanFailed is the approved sentence`, () =>
      assert.equal(scanMessages(locale).errorScanFailed, APPROVED_SCAN_FAILED[locale]));
    await test(`${locale}: WebsiteScan.errorGeneric keeps its text`, () =>
      assert.equal(scanMessages(locale).errorGeneric, GENERIC_UNCHANGED[locale]));
  }

  // ── No raw body: the displayed text for a non-OK answer ───────────────────
  for (const locale of ["fr", "en", "he"] as const) {
    const messages = scanMessages(locale);
    const t = (key: ScanErrorKey) => messages[key];
    for (const [status, expected] of [
      [429, "errorRateLimited"],
      [500, "errorScanFailed"],
    ] as const) {
      await test(`${locale}: ${status} with a JSON body shows the ${expected} sentence, not the body`, async () => {
        const res = new Response(JSON.stringify({ error: "rate_limited", retryAfter: 3600 }), {
          status,
          headers: { "Content-Type": "application/json", "Retry-After": "3600" },
        });
        const text = scanErrorText(res, t);
        assert.equal(text, messages[expected]);
        for (const leak of ["{", "rate_limited", "HTTP", String(status)]) {
          assert.ok(!text.includes(leak), `displayed text contains ${JSON.stringify(leak)}: ${text}`);
        }
        assert.equal(res.bodyUsed, false, "the body is never read");
      });
    }
  }

  // ── The wizard goes through these functions (no body read left) ─────────
  await test("the wizard shows the mapped sentences and never reads the response body", () => {
    const src = read("app/[locale]/dashboard/website-scan-wizard.tsx");
    assert.match(src, /scanErrorText\(res, t\)/);
    assert.match(src, /t\(scanStreamErrorKey\(ev\.message\)\)/);
    assert.match(src, /t\(scanErrorKey\("network"\)\)/);
    assert.doesNotMatch(src, /res\.(text|json)\(/);
    assert.doesNotMatch(src, /setFatalError\(ev\.message\)/);
    assert.doesNotMatch(src, /e\.message/);
  });

  // ── errorScanFailed belongs to the scan wizard only ──────────────────────
  await test("errorScanFailed is referenced only by the wizard and its error module (app/ components/ lib/)", () => {
    const allowed = new Set([
      "app/[locale]/dashboard/website-scan-error.ts",
      "app/[locale]/dashboard/website-scan-wizard.tsx",
    ]);
    const users = ["app", "components", "lib"]
      .flatMap(sourceFiles)
      .filter((f) => read(f).includes("errorScanFailed"));
    assert.ok(users.includes("app/[locale]/dashboard/website-scan-error.ts"), "the error module maps to it");
    assert.deepEqual(users.filter((f) => !allowed.has(f)), [], "no other module uses errorScanFailed");
  });

  // ── The mapping module stays import-free ─────────────────────────────────
  await test("website-scan-error.ts has no imports", () =>
    assert.doesNotMatch(read("app/[locale]/dashboard/website-scan-error.ts"), /^\s*import\s/m));

  console.log("website-scan-errors: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

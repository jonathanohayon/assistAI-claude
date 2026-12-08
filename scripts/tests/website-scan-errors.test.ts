// The website scan wizard shows OUR sentence for a failed scan: the approved
// rate-limit sentence for a 429 (5 scans per account per hour), the approved
// scan-failed sentence for an unknown code, and a hint (WebsiteScan.errors.<code>) for each
// code the scan service sends. Never the response body, an "HTTP 500" or a browser
// message such as "Failed to fetch".
// Run with:  npx tsx scripts/tests/website-scan-errors.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  MANUAL_ENTRY_HINT_KEY,
  scanErrorKey,
  scanErrorText,
  scanStreamErrorKey,
  type ScanErrorKey,
} from "../../app/[locale]/dashboard/website-scan-error";
import { SCAN_ERROR_CODES } from "../../lib/website-scan/scan-error-codes";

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

type ScanMessages = Record<string, string> & { errors?: Record<string, string> };
const scanMessages = (locale: string) =>
  (JSON.parse(read(`messages/${locale}.json`)) as { WebsiteScan: ScanMessages }).WebsiteScan;

/** The raw message of a ScanErrorKey ("errors.<code>" included). */
const rawMessage = (messages: ScanMessages, key: ScanErrorKey): string | undefined =>
  key.startsWith("errors.") ? messages.errors?.[key.slice("errors.".length)] : messages[key];
/** The text on screen: the <manual> tag (rendered by t.rich as a link) keeps only its words. */
const resolve = (messages: ScanMessages, key: ScanErrorKey): string | undefined =>
  rawMessage(messages, key)?.replace(/<\/?manual>/g, "");

// The VP's approved blocked_by_site hint (an offer, not an order), as shown on screen.
const APPROVED_BLOCKED: Record<Locale, { text: string; link: string }> = {
  fr: {
    text: "Ce site bloque les visites automatiques. Vous pouvez saisir vos informations à la main.",
    link: "saisir vos informations à la main",
  },
  en: { text: "This site blocks automated visits. You can enter your details by hand.", link: "enter your details by hand" },
  he: { text: "האתר הזה חוסם ביקורים אוטומטיים. אפשר להזין את הפרטים שלכם ידנית.", link: "להזין את הפרטים שלכם ידנית" },
};

const SUPPLIER_WORDS = /jina|openai|gpt|realtime|xai|grok|twilio|cloudflare/i;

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

  // ── Stream error codes → hints (WebsiteScan.errors.<code>) ────────────────
  for (const code of SCAN_ERROR_CODES) {
    const expected = code === "rate_limited" ? "errorRateLimited" : `errors.${code}`;
    await test(`stream error: code ${code} -> ${expected}`, () => assert.equal(scanStreamErrorKey(code), expected));
  }
  for (const unknown of ["dns_failure", "INTERNAL", "errors.timeout", "toString", "__proto__", null, {}, ["timeout"]]) {
    await test(`stream error: unknown code ${JSON.stringify(unknown)} -> errorScanFailed`, () =>
      assert.equal(scanStreamErrorKey(unknown), "errorScanFailed"));
  }

  for (const locale of ["fr", "en", "he"] as const) {
    const messages = scanMessages(locale);
    for (const code of SCAN_ERROR_CODES) {
      await test(`${locale}: code ${code} has a hint, with no "{", raw code or supplier word`, () => {
        const text = resolve(messages, scanStreamErrorKey(code));
        assert.ok(typeof text === "string" && text.trim().length > 0, `${locale}: no hint for ${code}`);
        assert.ok(!text.includes("{"), `${locale}/${code}: placeholder in ${text}`);
        for (const c of SCAN_ERROR_CODES) assert.ok(!text.includes(c), `${locale}/${code}: raw code ${c} in ${text}`);
        assert.doesNotMatch(text, SUPPLIER_WORDS, `${locale}/${code}: supplier word in ${text}`);
        assert.ok(text.length <= 140, `${locale}/${code}: hint too long (${text.length})`);
      });
    }
    await test(`${locale}: blocked_by_site is the approved offer, its manual-entry words wrapped in <manual>`, () => {
      assert.equal(MANUAL_ENTRY_HINT_KEY, "errors.blocked_by_site");
      assert.equal(resolve(messages, MANUAL_ENTRY_HINT_KEY), APPROVED_BLOCKED[locale].text);
      const raw = rawMessage(messages, MANUAL_ENTRY_HINT_KEY) ?? "";
      assert.deepEqual([...raw.matchAll(/<manual>(.*?)<\/manual>/g)].map((m) => m[1]), [APPROVED_BLOCKED[locale].link]);
    });
    await test(`${locale}: no other scan sentence carries a tag (plain t cannot format one)`, () => {
      for (const code of SCAN_ERROR_CODES) {
        const key = scanStreamErrorKey(code);
        if (key === MANUAL_ENTRY_HINT_KEY) continue;
        assert.doesNotMatch(rawMessage(messages, key) ?? "", /[<>]/, `${locale}/${code}`);
      }
    });
    await test(`${locale}: WebsiteScan.errors has no hint for a code the server cannot send`, () => {
      const known: readonly string[] = SCAN_ERROR_CODES;
      assert.deepEqual(Object.keys(messages.errors ?? {}).filter((k) => !known.includes(k)), []);
    });
  }

  await test("he: the hints write the brand in Latin letters (never תמרה)", () => {
    for (const text of Object.values(scanMessages("he").errors ?? {})) assert.doesNotMatch(text, /תמרה/);
  });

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
    assert.match(src, /const key = scanStreamErrorKey\(ev\.code\);/);
    assert.match(src, /t\.rich\(MANUAL_ENTRY_HINT_KEY,/);
    assert.match(src, /setFatalError\(t\(key\)\)/);
    assert.doesNotMatch(src, /setFatalError\(ev\.code\)/);
    assert.doesNotMatch(src, /ev\.message/);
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

  // ── The mapping module imports only the import-free code list ────────────
  await test("website-scan-error.ts imports only lib/website-scan/scan-error-codes", () => {
    const imports = read("app/[locale]/dashboard/website-scan-error.ts").match(/^\s*import\s[^;]*;/gm) ?? [];
    assert.equal(imports.length, 1, imports.join("\n"));
    assert.match(imports[0], /from "@\/lib\/website-scan\/scan-error-codes"/);
  });
  await test("scan-error-codes.ts has no imports (safe for the client bundle)", () =>
    assert.doesNotMatch(read("lib/website-scan/scan-error-codes.ts"), /^\s*import\s/m));

  console.log("website-scan-errors: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

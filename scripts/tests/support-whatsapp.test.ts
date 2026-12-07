// The support WhatsApp number is a SERVER env (SUPPORT_WHATSAPP), read by ONE
// reader (lib/support-whatsapp.ts) and handed down as a prop; the number
// itself never lives in the repo.
//   1. the reader: unset / alias / both / "+" stripped / invalid / spaces;
//      one masked warning per invalid value;
//   2. supportContact (lib/support-contact.ts) is the ONE builder of every
//      contact link: site greeting + label, null when unset; it imports no
//      React / next / DB / site module (a mail template can call it);
//   3. each caller renders the link it is handed and NO link with null; every
//      server place builds it with supportContact; no second builder;
//   4. the client graph ("use client" files and everything they import)
//      never reaches the reader / builder nor names the env (mutants caught);
//   5. no 9+-digit literal in components/ or lib/ code (comments stripped)
//      outside a short explained allow-list; the fallback mutant is caught.
// Mock numbers only. Run with:
//   npx tsx scripts/tests/support-whatsapp.test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CheckoutClosedNotice } from "../../app/[locale]/dashboard/billing/client";
import { TrialSupportLink } from "../../app/[locale]/dashboard/trial-support-link";
import { SupportFab } from "../../components/marketing/SupportFab";
import { TalkToUs } from "../../components/marketing/landing/TalkToUs";
import { supportContact, supportCopy, supportWhatsappUrl } from "../../lib/support-contact";
import { maskSupportWhatsapp, supportWhatsapp } from "../../lib/support-whatsapp";
import { scanSources } from "./helpers/source-scan";
import { importsOf, stripJsComments } from "./lib/vox-class-spaces";

const ROOT = path.resolve(__dirname, "..", "..");
const MOCK = "15550000000";
const READER = "lib/support-whatsapp.ts";
const BUILDER = "lib/support-contact.ts";
type Overrides = ReadonlyMap<string, string>;
const read = (rel: string, o: Overrides = new Map()) => o.get(rel) ?? readFileSync(path.join(ROOT, rel), "utf8");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const LOCALES = ["fr", "en", "he"] as const;

let failures = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}

// ── 1. The reader ────────────────────────────────────────────────────────────
test("reader: unset / alias / both / '+' stripped / invalid / spaces", () => {
  const quiet = console.warn;
  const warnings: string[] = [];
  console.warn = (...a: unknown[]) => void warnings.push(a.join(" "));
  try {
    assert.equal(supportWhatsapp({}), null, "unset");
    assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: "" }), null, "empty");
    assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: "  \n" }), null, "blank");
    assert.equal(supportWhatsapp({ NEXT_PUBLIC_SUPPORT_WHATSAPP: MOCK }), MOCK, "the alias alone");
    assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: MOCK, NEXT_PUBLIC_SUPPORT_WHATSAPP: "15550000009" }), MOCK, "both: SUPPORT_WHATSAPP wins");
    assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: " ", NEXT_PUBLIC_SUPPORT_WHATSAPP: MOCK }), MOCK, "blank primary: the alias");
    assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: "+972500000001" }), "972500000001", "a leading + is stripped");
    assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: `  ${MOCK}\n` }), MOCK, "trimmed");
    assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: "1555000" }), "1555000", "7 digits: the minimum");
    assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: "155500000000000" }), "155500000000000", "15 digits: the maximum");
    const INVALID = ["155500", "1555000000000000", "0155500000", "+1 555 000 0000", "1555-000-0000", "++15550000000", "abc", "1555000000O", "wa.me/15550000000"];
    for (const v of INVALID) assert.equal(supportWhatsapp({ SUPPORT_WHATSAPP: v }), null, `invalid: ${JSON.stringify(v)}`);
    assert.equal(supportWhatsapp({ NEXT_PUBLIC_SUPPORT_WHATSAPP: "abc" }), null, "an invalid alias");
    // One masked warning per distinct invalid value; never the value.
    const before = warnings.length;
    supportWhatsapp({ SUPPORT_WHATSAPP: "155500" });
    assert.equal(warnings.length, before, "an invalid value already seen: no second warning");
    supportWhatsapp({ SUPPORT_WHATSAPP: "1555000000099999" });
    supportWhatsapp({ SUPPORT_WHATSAPP: "1555000000099999" });
    assert.equal(warnings.length, before + 1, "a new invalid value: ONE warning");
    for (const w of warnings) {
      assert.match(w, /^\[support\] SUPPORT_WHATSAPP=.{0,2}… \(\d+ chars\) is not an E\.164 number/, `the warning: ${w}`);
      assert.doesNotMatch(w.replace("E.164", "").replace(/\(\d+ chars\)/, ""), /\d{3}/, `the warning never prints the number: ${w}`);
    }
    assert.equal(maskSupportWhatsapp(MOCK), "15… (11 chars)");
    // process.env is the default.
    const saved = process.env.SUPPORT_WHATSAPP;
    process.env.SUPPORT_WHATSAPP = MOCK;
    assert.equal(supportWhatsapp(), MOCK, "process.env by default");
    if (saved === undefined) delete process.env.SUPPORT_WHATSAPP;
    else process.env.SUPPORT_WHATSAPP = saved;
  } finally {
    console.warn = quiet;
  }
});

// ── 2. The one builder ───────────────────────────────────────────────────────
const ENV = { SUPPORT_WHATSAPP: MOCK };
const voxMessages = (l: string) => JSON.parse(read(`messages/vox/${l}.json`)).Vox;

test("supportContact: the site's greeting and label, null while unset", () => {
  assert.equal(supportContact("reception", "fr", {}), null, "unset → null");
  assert.equal(supportContact("vox", "fr", { SUPPORT_WHATSAPP: "abc" }), null, "invalid → null");
  for (const l of LOCALES) {
    const m = messages(l).Support;
    for (const site of ["reception", "leads"] as const) {
      assert.deepEqual(supportContact(site, l, ENV), {
        whatsappUrl: `https://wa.me/${MOCK}?text=${encodeURIComponent(m.waGreeting)}`,
        greeting: m.waGreeting,
        label: m.waLabel,
      }, `${site} ${l}`);
    }
  }
  for (const l of ["fr", "en"]) {
    const v = voxMessages(l).activate;
    const c = supportContact("vox", l, { SUPPORT_WHATSAPP: ` +${MOCK} ` })!;
    assert.equal(c.whatsappUrl, `https://wa.me/${MOCK}?text=${encodeURIComponent(v.waGreeting)}`, `vox ${l}`);
    assert.match(c.greeting, /Vox Tamara/, `vox ${l}: names Vox Tamara`);
    assert.doesNotMatch(c.greeting + c.whatsappUrl, /aitamara/i, `vox ${l}: never aitamara`);
    assert.equal(c.label, v.whatsapp);
  }
  // Unknown locale → French copy; the URL helper is the contact's URL.
  assert.deepEqual(supportCopy("vox", "he"), supportCopy("vox", "fr"));
  assert.equal(supportWhatsappUrl("reception", "en", ENV), supportContact("reception", "en", ENV)!.whatsappUrl);
  assert.equal(supportWhatsappUrl("reception", "en", {}), null);
});

// What the builder may import, transitively: itself, the reader, the message catalogues.
function builderImports(o: Overrides = new Map()): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const queue = [BUILDER];
  while (queue.length) {
    const f = queue.shift()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const spec of importsOf(read(f, o))) {
      out.push(`${f} → ${spec}`);
      const t = resolve(f, spec);
      if (t) queue.push(t);
    }
  }
  return out;
}
const PURE_IMPORT = /^(?:\.\/support-whatsapp|\.\.\/messages\/(?:vox\/)?(?:fr|en|he)\.json)$/;
const pureOffenders = (o: Overrides = new Map()) => builderImports(o).filter((x) => !PURE_IMPORT.test(x.split(" → ")[1]));

test("supportContact imports nothing site / React / next / DB-specific (an e-mail can call it)", () => {
  assert.deepEqual(pureOffenders(), []);
  assert.ok(builderImports().some((x) => x.endsWith("./support-whatsapp")), "the scan reads the builder's imports");
  for (const bad of ['import { db } from "@/lib/db";', 'import { useTranslations } from "next-intl";', 'import { headers } from "next/headers";', 'import { createElement } from "react";', 'import { currentSite } from "./sites";']) {
    const m = new Map([[BUILDER, `${bad}\n${read(BUILDER)}`]]);
    assert.ok(pureOffenders(m).length > 0, `mutant caught: ${bad}`);
  }
  // The reader it uses is pure too: no import at all.
  assert.deepEqual(importsOf(read(READER)), [], "lib/support-whatsapp.ts imports nothing");
});

// ── 3. Each caller: the link it is handed, none with null ───────────────────
type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;
const render = (l: string, el: ReactElement) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: l, messages: messages(l), timeZone: "UTC" } as ProviderProps, el));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const urlOf = (l: string) => supportWhatsappUrl("reception", l, ENV)!;

test("SupportFab: the button with the mock link; nothing with null", () => {
  for (const l of LOCALES) {
    const html = render(l, createElement(SupportFab, { href: urlOf(l) }));
    assert.ok(html.includes(`href="${esc(urlOf(l))}"`) && html.includes(`https://wa.me/${MOCK}?text=`), `${l}: the link`);
    assert.equal(render(l, createElement(SupportFab, { href: null })), "", `${l}: no button`);
  }
});

test("TalkToUs: the section with the mock link; no section with null", () => {
  const copy = { kicker: "Mock kicker", title: "Mock title", subtitle: "Mock subtitle", button: "Mock button" };
  for (const l of LOCALES) {
    const html = render(l, createElement(TalkToUs, { ...copy, href: urlOf(l) }));
    assert.ok(html.includes(`https://wa.me/${MOCK}?text=`) && html.includes("Mock button"), `${l}: the button`);
    assert.equal(render(l, createElement(TalkToUs, { ...copy, href: null })), "", `${l}: no section (its one purpose is the button)`);
  }
});

test("Billing CheckoutClosedNotice: 'write to us' + link with a number; the true sentence alone without", () => {
  for (const l of LOCALES) {
    const m = messages(l);
    const props = { text: m.DashboardBilling.checkoutClosed, textNoContact: m.DashboardBilling.checkoutClosedNoContact, linkLabel: m.Support.waLabel };
    const withLink = render(l, createElement(CheckoutClosedNotice, { ...props, href: urlOf(l) }));
    assert.ok(withLink.includes(`https://wa.me/${MOCK}?text=`) && withLink.includes(esc(props.text)), `${l}: link + 'write to us'`);
    const none = render(l, createElement(CheckoutClosedNotice, { ...props, href: supportWhatsappUrl("reception", l, {}) }));
    assert.ok(!none.includes("wa.me") && !none.includes("<a"), `${l}: no link`);
    assert.ok(!none.includes(esc(props.text)) && none.includes(esc(props.textNoContact)), `${l}: no 'write to us'`);
  }
});

test("TrialSupportLink: the link with the mock link; nothing with null", () => {
  for (const l of LOCALES) {
    assert.ok(render(l, createElement(TrialSupportLink, { href: urlOf(l) })).includes(`https://wa.me/${MOCK}?text=`), `${l}: the link`);
    assert.equal(render(l, createElement(TrialSupportLink, { href: null })), "", `${l}: no link`);
  }
});
// The gate, the hero and the vox places are rendered in all states in their
// own suites; here: every server place builds the link with supportContact.
test("the server places build the link with lib/support-contact.ts; no second builder", () => {
  const R = 'supportWhatsappUrl\\("reception", locale\\)';
  const PLACES: [string, RegExp][] = [
    ["app/[locale]/page.tsx", new RegExp(`<HomePage [^>]*supportUrl=\\{${R}\\}`)],
    ["app/[locale]/sales/page.tsx", /<HomePage [^>]*supportUrl=\{supportWhatsappUrl\("leads", locale\)\}/],
    ["app/[locale]/connect/page.tsx", new RegExp(`<HomePage [^>]*supportUrl=\\{${R}\\}`)],
    ["app/[locale]/dashboard/layout.tsx", new RegExp(`const supportUrl = ${R};`)],
    ["app/[locale]/dashboard/billing/page.tsx", new RegExp(`supportUrl=\\{${R}\\}`)],
    ["app/[locale]/dashboard/config/config-page.tsx", new RegExp(`supportUrl=\\{${R}\\}`)],
    // Vox (VP 07/12): the same number with the vox greeting, next to the optional VOX_SUPPORT_EMAIL.
    ["app/vox-site/[locale]/tarifs/page.tsx", /<PricingSection [^>]*supportUrl=\{supportWhatsappUrl\("vox", locale\)\}/],
    ["app/vox-site/[locale]/aide/page.tsx", /<HelpContent [^>]*supportUrl=\{supportWhatsappUrl\("vox", locale\)\}/],
    ["app/vox-site/[locale]/aide/demarrer/page.tsx", /<StartAskUs [^>]*waUrl=\{supportWhatsappUrl\("vox", locale\)\}/],
    ["app/vox-site/[locale]/compte/render.tsx", /<AgentWizard [^>]*supportUrl=\{supportWhatsappUrl\("vox", l, deps\.env\)\}/],
    ["app/vox-site/[locale]/compte/billing-source.ts", /supportUrl: deps\.supportUrl === undefined \? supportWhatsappUrl\("vox", locale, deps\.env\) : deps\.supportUrl/],
  ];
  for (const [f, re] of PLACES) {
    const src = stripJsComments(read(f));
    assert.match(src, re, `${f}: builds the link with supportWhatsappUrl`);
    assert.match(src, /import \{ supportWhatsappUrl \} from "@\/lib\/support-contact";/, `${f}: imports the builder`);
  }
  // No second builder: "wa.me" appears in code only in lib/support-contact.ts,
  // and no other module calls the reader.
  const scan = scanSources(["app", "components", "lib"], { ext: /\.tsx?$/ });
  const builders = scan.files.filter((f) => /wa\.me/.test(stripJsComments(read(f))));
  assert.deepEqual(builders, [BUILDER], "one wa.me builder");
  const readers = scan.files.filter((f) => f !== READER && /\bsupportWhatsapp\(/.test(stripJsComments(read(f))));
  assert.deepEqual(readers, [BUILDER], "only the builder calls the reader (gate:vox aside, in scripts/)");
});

// ── 4. The client graph ──────────────────────────────────────────────────────
function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = spec.slice(2);
  else if (spec.startsWith(".")) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else return null;
  for (const cand of [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
    if (/\.(tsx?|mjs|js)$/.test(cand) && existsSync(path.join(ROOT, cand)) && statSync(path.join(ROOT, cand)).isFile()) return cand;
  }
  return null;
}
const isClient = (src: string) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*\s*["']use client["']/.test(src);
const ENV_NAME = /SUPPORT_WHATSAPP/;
const CLIENT_ROOTS = ["app", "components", "lib", "i18n"].filter((d) => existsSync(path.join(ROOT, d)));
const ALL_SOURCES = scanSources(CLIENT_ROOTS, { ext: /\.tsx?$/ }).files;

function clientGraphOffenders(o: Overrides = new Map()): string[] {
  const entries = ALL_SOURCES.filter((f) => isClient(read(f, o)));
  assert.ok(entries.length >= 50, `the guard sees the client files (${entries.length})`);
  for (const f of ["components/marketing/SupportFab.tsx", "components/vox/ClaimNotice.tsx", "components/vox/AgentWizard.tsx", "app/[locale]/dashboard/billing/client.tsx"]) {
    assert.ok(entries.includes(f), `${f} is a client entry`);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const queue = entries.map((f) => [f, f] as const);
  while (queue.length) {
    const [file, from] = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (file === READER || file === BUILDER) {
      out.push(`${from} → reaches ${file}`);
      continue;
    }
    const src = read(file, o);
    if (ENV_NAME.test(stripJsComments(src))) out.push(`${file} (client graph of ${from}) names SUPPORT_WHATSAPP`);
    for (const spec of importsOf(src)) {
      const t = resolve(file, spec);
      if (t) queue.push([t, from]);
    }
  }
  return out;
}

test("client graph: no client module reaches the reader / builder or names the env; mutants caught", () => {
  assert.deepEqual(clientGraphOffenders(), []);
  const fab = "components/marketing/SupportFab.tsx";
  const direct = new Map([[fab, read(fab).replace(/("use client";\n)/, `$1import { supportWhatsapp } from "@/lib/support-whatsapp";\n`)]]);
  assert.ok(clientGraphOffenders(direct).some((x) => x.includes(READER)), "direct import mutant caught");
  const claim = "components/vox/ClaimNotice.tsx";
  const vox = new Map([[claim, read(claim).replace(/("use client";\n)/, `$1import { supportWhatsapp } from "@/lib/support-whatsapp";\n`)]]);
  assert.ok(clientGraphOffenders(vox).some((x) => x.includes(READER)), "vox client import mutant caught");
  const voxHelper = "components/vox/support.ts";
  const voxIndirect = new Map([[voxHelper, `${read(voxHelper)}\nexport const leak = process.env.SUPPORT_WHATSAPP;\n`]]);
  assert.ok(clientGraphOffenders(voxIndirect).some((x) => x.includes("names SUPPORT_WHATSAPP")), "vox helper env read mutant caught");
  const hero = "app/[locale]/dashboard/config/hero-section.tsx";
  const builder = new Map([[hero, read(hero).replace(/("use client";\n)/, `$1import { supportContact } from "@/lib/support-contact";\n`)]]);
  assert.ok(clientGraphOffenders(builder).some((x) => x.includes(BUILDER)), "a client importing the builder is caught");
  for (const name of ["NEXT_PUBLIC_SUPPORT_WHATSAPP", "SUPPORT_WHATSAPP"]) {
    const envRead = new Map([[fab, `${read(fab)}\nexport const leak = process.env.${name};\n`]]);
    assert.ok(clientGraphOffenders(envRead).some((x) => x.includes("names SUPPORT_WHATSAPP")), `client env read mutant caught: ${name}`);
  }
});

// ── 5. No 9+-digit literal in components/ and lib/ ───────────────────────────
// A standalone run of 9+ digits (a phone number written out). Not matched: a
// run glued to a letter, "-", "." or "#" (uuids, image ids, hex, 0x…), and
// numbers written with separators (86_400_000).
const LONG_DIGITS = /(?<![\w.#-])\d{9,}(?![\w-])/g;
// Fixtures: files whose purpose is mock data (fictional ranges only).
const FIXTURE_FILES = new Set([
  // The mock connectors (+972 50 000 000x, +33 1 99 00 …): fictional numbers by construction.
  "lib/connectors/mock.ts",
  // The product previews' sample callers, in the reserved fiction ranges (+33 1 99 00, +1 202 555 01xx, +972 50 000 0…).
  "lib/preview-samples.ts",
  // The seeded demo legal copy's contact line: the +1 555 fiction range.
  "lib/db/seed-texts.ts",
]);
// Exact literals allowed elsewhere, each with its reason.
const ALLOWED_LITERALS: Record<string, string> = {
  // The voice prompt's digit-by-digit reading example: a mock 050 000 0123.
  "lib/agent-prompt-defaults.ts:0500000123": "mock reading example",
};
const isTestOrFixture = (f: string) => /(^|\/)(tests?|__tests__|fixtures?)\//.test(f) || /\.(test|spec|fixture)\.tsx?$/.test(f) || FIXTURE_FILES.has(f);

function longDigitOffenders(o: Overrides = new Map()): string[] {
  const scan = scanSources(["components", "lib"], { ext: /\.tsx?$/ });
  assert.ok(scan.files.length >= 300, `the guard reads the tree (${scan.files.length} files)`);
  const out: string[] = [];
  for (const f of scan.files) {
    if (isTestOrFixture(f)) continue;
    for (const m of stripJsComments(read(f, o)).matchAll(LONG_DIGITS)) {
      if (!ALLOWED_LITERALS[`${f}:${m[0]}`]) out.push(`${f}: a ${m[0].length}-digit literal`);
    }
  }
  return out;
}

test("guard: no 9+-digit literal in components/ or lib/ code (comments stripped)", () => {
  assert.deepEqual(longDigitOffenders(), []);
  // Mutant: the hard-coded fallback back (a mock number stands in for it).
  const fab = "components/marketing/SupportFab.tsx";
  const fallback = new Map([[fab, `${read(fab)}\nconst rawPhone = process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP ?? "${MOCK}";\n`]]);
  assert.deepEqual(longDigitOffenders(fallback), [`${fab}: a ${MOCK.length}-digit literal`], "fallback mutant caught");
  const plus = new Map([[fab, `${read(fab)}\nconst p = "+${MOCK}";\n`]]);
  assert.equal(longDigitOffenders(plus).length, 1, "with a +: caught");
  // Not matched: comments, separators, uuids, hex.
  const benign = new Map([[fab, `${read(fab)}\n// ${MOCK} in a comment\nconst ms = 86_400_000;\nconst id = "00000000-0000-4000-8000-000000000001";\nconst c = "#123456789";\n`]]);
  assert.deepEqual(longDigitOffenders(benign), [], "comments, separators, uuids and hex pass");
  // The allow-list is short and every entry still matches something.
  assert.ok(FIXTURE_FILES.size + Object.keys(ALLOWED_LITERALS).length <= 5, "a short allow-list");
  for (const key of Object.keys(ALLOWED_LITERALS)) {
    const [f, lit] = key.split(":");
    assert.ok(stripJsComments(read(f)).includes(lit), `allow-list entry still used: ${key}`);
  }
});

if (failures) {
  console.error(`support-whatsapp: ${failures} failed`);
  process.exit(1);
}
console.log("support-whatsapp: all passed");

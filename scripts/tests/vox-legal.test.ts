// V11: the vox legal pages (mentions légales, confidentialité, conditions).
//   - one content file (content/vox-legal.ts); while a text is not supplied
//     the page shows ONLY the placeholder sentence, per locale, noindex;
//   - a supplied (mock) text renders as plain text, the placeholder gone;
//   - the texts are the VP's FR drafts (verbatim, sentences pinned) + their EN
//     translation; the drafts' bracketed fields come ONLY from the publisher
//     config (lib/vox-legal-config.ts): while ANY field a page needs is unset
//     that page is the placeholder; all set → the full text, never a bracket;
//   - the launch gate (scripts/gates/vox-launch-gates.ts) reports every
//     placeholder and draft marker, passes on a complete mock; it is NOT a
//     failure here (CI stays green while the texts are drafted): this test
//     prints it as "pending", and `npm run gate:vox` is the one that fails.
// Mock publisher data only (never a real company). Run with:
//   npx tsx scripts/tests/vox-legal.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LegalContent, voxLegalMetadata } from "../../app/vox-site/[locale]/legal-page";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VOX_PATHS } from "../../components/vox/routes";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import {
  VOX_LEGAL,
  VOX_LEGAL_FIELDS,
  VOX_LEGAL_PAGES,
  VOX_LEGAL_TEXTS,
  voxLegalContent,
  voxLegalPageText,
  voxLegalStrings,
  type VoxLegalContent,
  type VoxLegalField,
  type VoxLegalTemplates,
} from "../../content/vox-legal";
import { VOX_LEGAL_CONFIG, type VoxLegalConfig } from "../../lib/vox-legal-config";
import { supportWhatsapp } from "../../lib/support-whatsapp";
import { voxSupportEmail } from "../../lib/vox-support-email";
import { voxLaunchGates, voxLegalGate, voxSupportGate } from "../gates/vox-launch-gates";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReturnType<typeof createElement>;
const ROOT = path.resolve(__dirname, "..", "..");
const render = (locale: VoxLocale, page: (typeof VOX_LEGAL_PAGES)[number], content: VoxLegalContent) =>
  renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(LegalContent, { locale, page, content })));
const placeholder = (l: VoxLocale) => VOX_MESSAGES[l].Vox.legal.placeholder;
const PLACEHOLDERS = VOX_LOCALES.map(placeholder);

const empty = (): VoxLegalContent => ({ legal: { fr: null, en: null }, privacy: { fr: null, en: null }, terms: { fr: null, en: null } });
const mockText = (tag: string) => ({ sections: [{ heading: `Mock heading ${tag}`, paragraphs: [`Mock paragraph ${tag}.`, "  "] }] });
const full = (): VoxLegalContent => {
  const c = empty();
  for (const p of VOX_LEGAL_PAGES) for (const l of VOX_LOCALES) c[p][l] = mockText(`${p}-${l}`);
  return c;
};

// The placeholder copy is exactly the agreed sentence.
assert.equal(placeholder("fr"), "Texte en cours de rédaction.");
assert.equal(placeholder("en"), "Text being drafted.");
// The three pages are the footer's (V0's VOX_PATHS).
assert.deepEqual([VOX_PATHS.legal, VOX_PATHS.privacy, VOX_PATHS.terms], ["/mentions-legales", "/confidentialite", "/conditions"]);

for (const p of VOX_LEGAL_PAGES) {
  for (const l of VOX_LOCALES) {
    // Empty state: only the placeholder, one h1, no other text in the body.
    const html = render(l, p, empty());
    assert.match(html, /data-legal-state="placeholder"/, `${p} ${l}: placeholder state`);
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1);
    assert.ok(html.includes(`>${VOX_MESSAGES[l].Vox.legal.pages[p].h1.replace(/'/g, "&#x27;")}</h1>`), `${p} ${l}: h1`);
    const body = html.slice(html.indexOf("</h1>"));
    assert.deepEqual(
      body.replace(/<[^>]+>/g, " ").trim().split(/\s{2,}/).filter(Boolean),
      [placeholder(l).replace(/'/g, "&#x27;")],
      `${p} ${l}: only the placeholder sentence`,
    );
    // Blank text = still the placeholder (never an empty page).
    const blank = empty();
    blank[p][l] = { sections: [{ heading: "Mock", paragraphs: ["   ", ""] }] };
    assert.match(render(l, p, blank), /data-legal-state="placeholder"/, `${p} ${l}: blank text → placeholder`);
    // A supplied text: rendered as text, the placeholder gone; the other locale stays a placeholder.
    const one = empty();
    one[p][l] = mockText("x");
    const filled = render(l, p, one);
    assert.match(filled, /data-legal-state="text"/);
    assert.ok(filled.includes("Mock heading x") && filled.includes("Mock paragraph x."), `${p} ${l}: text shown`);
    assert.ok(!filled.includes(placeholder(l)), `${p} ${l}: no placeholder next to a text`);
    const other = VOX_LOCALES.find((x) => x !== l)!;
    assert.match(render(other, p, one), /data-legal-state="placeholder"/, `${p}: ${other} not supplied → placeholder`);
    // Plain text only: markup in a text is escaped, never rendered.
    const html2 = empty();
    html2[p][l] = { sections: [{ paragraphs: ["<script>alert(1)</script>"] }] };
    assert.ok(!render(l, p, html2).includes("<script>"), `${p} ${l}: text is escaped`);
  }
}
console.log("  ✓ legal pages: placeholder-only until supplied, text when supplied, per locale");

// ── The real texts: the publisher config (lib/vox-legal-config.ts) ────────
const MOCK: VoxLegalConfig = {
  publisherName: "Société Exemple SAS",
  legalForm: "société par actions simplifiée (exemple)",
  registrationNumber: "RCS Exemple 000 000 000",
  address: "1 rue de l'Exemple, 75000 Paris",
  publicationDirector: "Jeanne Exemple",
  governingLaw: { fr: "exemplien", en: "Examplish" },
  courtsCity: "Exempleville",
  lastUpdated: "2026-12-10",
};
const FIELDS = Object.keys(MOCK) as VoxLegalField[];
type Page = (typeof VOX_LEGAL_PAGES)[number];
const visible = (html: string) =>
  html
    .slice(html.indexOf("</h1>"))
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
const unset = (field: VoxLegalField, value: unknown = null): VoxLegalConfig => ({ ...MOCK, [field]: value });
// The rule, re-derived independently: a needed field unset → no text; all set → a text, no bracket.
const fieldSet = (c: VoxLegalConfig, f: VoxLegalField, l: VoxLocale) => {
  const v = f === "governingLaw" ? c.governingLaw?.[l] : c[f];
  return typeof v === "string" && v.trim() !== "" && !/[[\]]/.test(v);
};
const violations = (content: VoxLegalContent, config: VoxLegalConfig): string[] => {
  const out: string[] = [];
  for (const p of VOX_LEGAL_PAGES)
    for (const l of VOX_LOCALES) {
      const text = content[p][l];
      const ready = VOX_LEGAL_FIELDS[p].every((f) => fieldSet(config, f, l));
      if (text && !ready) out.push(`${p} ${l}: text with a field unset`);
      if (!text && ready) out.push(`${p} ${l}: placeholder with every field set`);
      if (text && voxLegalStrings(text).some((x) => /[[\]]/.test(x))) out.push(`${p} ${l}: bracket left`);
    }
  return out;
};

// Today: every field unset → each page, FR + EN, is exactly the placeholder (the real default content).
for (const f of FIELDS) assert.equal(VOX_LEGAL_CONFIG[f], null, `config ${f} unset today`);
assert.deepEqual(VOX_LEGAL, voxLegalContent(VOX_LEGAL_CONFIG));
assert.deepEqual(violations(VOX_LEGAL, VOX_LEGAL_CONFIG), []);
for (const p of VOX_LEGAL_PAGES) {
  for (const l of VOX_LOCALES) {
    assert.equal(VOX_LEGAL[p][l], null, `${p} ${l}: null today`);
    const html = renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(LegalContent, { locale: l, page: p })));
    assert.match(html, /data-legal-state="placeholder"/);
    assert.deepEqual(visible(html).trim().split(/\s{2,}/).filter(Boolean), [placeholder(l)], `${p} ${l}: today = only the placeholder`);
  }
}

// A complete (mock) config → each page shows its text, the mock values, no bracket, no placeholder.
const MOCK_VALUES: Record<Page, Record<VoxLocale, string[]>> = {
  legal: {
    fr: ["Société Exemple SAS", "société par actions simplifiée (exemple)", "RCS Exemple 000 000 000", "1 rue de l'Exemple, 75000 Paris", "Jeanne Exemple"],
    en: ["Société Exemple SAS", "société par actions simplifiée (exemple)", "RCS Exemple 000 000 000", "1 rue de l'Exemple, 75000 Paris", "Jeanne Exemple"],
  },
  privacy: { fr: ["Société Exemple SAS", "10 décembre 2026"], en: ["Société Exemple SAS", "10 December 2026"] },
  terms: { fr: ["10 décembre 2026", "au droit exemplien", "tribunaux de Exempleville"], en: ["10 December 2026", "Examplish law", "courts of Exempleville"] },
};
const mockContent = voxLegalContent(MOCK);
assert.deepEqual(violations(mockContent, MOCK), []);
assert.deepEqual(voxLegalGate(mockContent, PLACEHOLDERS), [], "the real texts carry no draft marker (the launch gate passes on a complete config)");
for (const p of VOX_LEGAL_PAGES) {
  for (const l of VOX_LOCALES) {
    const html = render(l, p, mockContent);
    const text = visible(html);
    assert.match(html, /data-legal-state="text"/, `${p} ${l}: text`);
    assert.ok(!/[[\]]/.test(text), `${p} ${l}: no bracket on the page`);
    assert.ok(!text.includes(placeholder(l)), `${p} ${l}: no placeholder`);
    for (const v of MOCK_VALUES[p][l]) assert.ok(text.includes(v), `${p} ${l}: shows "${v}"`);
  }
  // EN is the same structure as FR (sections, paragraphs, list items).
  const shape = (l: VoxLocale) => mockContent[p][l]!.sections.map((s) => [Boolean(s.heading), s.paragraphs.length, s.items?.length ?? 0]);
  assert.deepEqual(shape("en"), shape("fr"), `${p}: EN mirrors FR`);
  // Each page's declared fields suffice: only those set → the text (no hidden bracket).
  const only = Object.fromEntries(FIELDS.map((f) => [f, VOX_LEGAL_FIELDS[p].includes(f) ? MOCK[f] : null])) as VoxLegalConfig;
  for (const l of VOX_LOCALES) assert.ok(voxLegalPageText(only, p, l), `${p} ${l}: its own fields are enough`);
}
console.log("  ✓ publisher config: all unset today → placeholder; complete mock → full text, mock values, no bracket");

// One field unset (null, blank, or itself a bracket) → every page needing it falls back; the others keep their text.
for (const f of FIELDS) {
  for (const bad of [null, "   ", "[À COMPLÉTER]"]) {
    const config = f === "governingLaw" ? unset(f, bad === null ? null : { fr: bad, en: bad }) : unset(f, bad);
    const content = voxLegalContent(config);
    assert.deepEqual(violations(content, config), [], `${f}=${JSON.stringify(bad)}`);
    for (const p of VOX_LEGAL_PAGES) {
      for (const l of VOX_LOCALES) {
        const needs = VOX_LEGAL_FIELDS[p].includes(f);
        assert.equal(content[p][l] === null, needs, `${f}=${JSON.stringify(bad)}: ${p} ${l} ${needs ? "placeholder" : "text"}`);
        if (needs) assert.match(render(l, p, content), /data-legal-state="placeholder"/);
      }
    }
  }
}
assert.ok(FIELDS.every((f) => VOX_LEGAL_PAGES.some((p) => VOX_LEGAL_FIELDS[p].includes(f))), "every config field is used by a page");
// A malformed date is unset; a governing law set in one locale only → that locale only.
for (const d of ["10/12/2026", "2026-02-30", "2026-12-1"]) assert.equal(voxLegalContent({ ...MOCK, lastUpdated: d }).terms.fr, null, `date "${d}" unset`);
{
  const c = voxLegalContent({ ...MOCK, governingLaw: { fr: "exemplien", en: null } });
  assert.ok(c.terms.fr && c.terms.en === null, "governing law per locale");
}
console.log("  ✓ one field unset (null / blank / bracket / bad date) → the pages needing it show the placeholder");

// The FR text is the VP's draft, verbatim (a few exact sentences per page).
const frText = (p: Page) => voxLegalStrings(mockContent[p].fr!).join("\n");
const PINNED: Record<Page, string[]> = {
  legal: [
    "Le site vox.aitamara.com (« Vox Tamara ») est édité par Société Exemple SAS, société par actions simplifiée (exemple), immatriculée sous le numéro RCS Exemple 000 000 000, dont le siège est situé 1 rue de l'Exemple, 75000 Paris.",
    "Le site et sa base de données sont hébergés par Railway Corporation, sur des serveurs situés dans l'Union européenne (Pays-Bas).",
    "Votre agent, son code et ses contenus restent les vôtres.",
  ],
  privacy: [
    "Les mots de passe ne sont jamais stockés en clair : ils sont hachés. Les secrets de vos agents sont chiffrés au repos.",
    "À ce jour : Railway (hébergement du site, du moteur d'appels et de la base de données, aux Pays-Bas) ;",
    "Nous ne conservons pas l'enregistrement audio des appels : seule la transcription est gardée.",
    "Il n'utilise ni cookie publicitaire ni outil de mesure d'audience tiers.",
    "Dernière mise à jour : 10 décembre 2026.",
  ],
  terms: [
    "Un essai de 14 jours ou de 100 minutes d'appel, au premier des deux atteint, avec un agent et son numéro, sans carte bancaire.",
    "49 € par mois pour le premier agent et son numéro ; 19 € par mois pour chaque agent supplémentaire, numéro compris.",
    "Le service est fourni en l'état.",
    "Ces conditions sont soumises au droit exemplien, et les litiges relèvent des tribunaux de Exempleville, sous réserve des règles impératives qui vous protègent.",
  ],
};
for (const p of VOX_LEGAL_PAGES) for (const sentence of PINNED[p]) assert.ok(frText(p).includes(sentence), `${p} FR verbatim: "${sentence.slice(0, 50)}…"`);
assert.ok(voxLegalStrings(mockContent.privacy.en!).join("\n").includes("Your agents' secrets are encrypted at rest."), "EN keeps the claim as is");
console.log("  ✓ FR text = the drafts' wording (pinned sentences), EN keeps the claims");

// Mutants: each is caught.
{
  // 1. A bracket left in a template, every field set → the page refuses it (placeholder); the rule check flags it too.
  const leaky: VoxLegalTemplates = {
    ...VOX_LEGAL_TEXTS,
    legal: { ...VOX_LEGAL_TEXTS.legal, fr: (f) => ({ sections: [{ paragraphs: [`Édité par [DÉNOMINATION] (${f.publisherName}).`] }] }) },
  };
  assert.equal(voxLegalPageText(MOCK, "legal", "fr", leaky), null, "mutant: bracket left → placeholder");
  const bracketed = voxLegalContent(MOCK);
  bracketed.legal.fr = { sections: [{ paragraphs: ["Édité par [DÉNOMINATION]."] }] };
  assert.ok(violations(bracketed, MOCK).some((v) => v.includes("bracket")), "mutant caught: a bracket on a set page");
  // 2. A page showing text with a field unset: the rule check flags it; and a fields list that forgets a
  //    field the text uses still never renders (the forgotten value reads as a bracket → placeholder).
  const config = unset("publisherName");
  const shown = voxLegalContent(config);
  shown.privacy.fr = mockContent.privacy.fr;
  assert.ok(violations(shown, config).some((v) => v.includes("field unset")), "mutant caught: text with a field unset");
  const forgetful = { ...VOX_LEGAL_FIELDS, legal: VOX_LEGAL_FIELDS.legal.filter((f) => f !== "publisherName") };
  assert.equal(voxLegalPageText(config, "legal", "fr", VOX_LEGAL_TEXTS, forgetful), null, "mutant: forgotten field → placeholder");
  // 3. A text withheld although every field is set is flagged too.
  const hidden = voxLegalContent(MOCK);
  hidden.terms.en = null;
  assert.ok(violations(hidden, MOCK).some((v) => v.includes("placeholder with every field set")), "mutant caught: text withheld");
}
console.log("  ✓ mutants: a bracket on a set page, a text with a field unset, a text withheld");

// ── The launch gate ──────────────────────────────────────────────────────────
assert.equal(voxLegalGate(empty(), PLACEHOLDERS).length, VOX_LEGAL_PAGES.length * VOX_LOCALES.length, "every empty text is pending");
assert.deepEqual(voxLegalGate(full(), PLACEHOLDERS), [], "a complete text passes");
const mutants: [string, (c: VoxLegalContent) => void][] = [
  ["one locale missing", (c) => (c.terms.en = null)],
  ["blank paragraphs", (c) => (c.privacy.fr = { sections: [{ paragraphs: [" "] }] })],
  ["the placeholder as text", (c) => (c.legal.fr = { sections: [{ paragraphs: [placeholder("fr")] }] })],
  ["the EN placeholder as text", (c) => (c.legal.en = { sections: [{ paragraphs: [placeholder("en")] }] })],
  ["lorem ipsum", (c) => (c.legal.en = { sections: [{ paragraphs: ["Lorem ipsum dolor."] }] })],
  ["TODO", (c) => (c.terms.fr = { sections: [{ heading: "TODO", paragraphs: ["Mock."] }] })],
  ["bracket blank", (c) => (c.privacy.en = { sections: [{ paragraphs: ["Published by [company name]."] }] })],
  ["à compléter", (c) => (c.terms.fr = { sections: [{ paragraphs: ["Siège : à compléter."] }] })],
];
for (const [name, mutate] of mutants) {
  const c = full();
  mutate(c);
  assert.ok(voxLegalGate(c, PLACEHOLDERS).length >= 1, `gate mutant caught: ${name}`);
}
console.log("  ✓ launch gate: pending on every placeholder / draft marker, passes on a complete text");

// ── The support contact gate (SUPPORT_WHATSAPP or VOX_SUPPORT_EMAIL) ─────────
// Mock values only: 15550000000, support@vox-mock.fr.
const PHONE = "15550000000";
assert.equal(voxSupportGate(null, null).length, 1, "neither → pending");
assert.match(voxSupportGate(null, null)[0], /neither SUPPORT_WHATSAPP nor VOX_SUPPORT_EMAIL is set/);
assert.deepEqual(voxSupportGate(null, PHONE), [], "WhatsApp only → passes");
assert.deepEqual(voxSupportGate("support@vox-mock.fr", null), [], "a plausible address only → passes");
assert.deepEqual(voxSupportGate("support@vox-mock.fr", PHONE), [], "both → passes");
for (const bad of ["", "support", "support@", "@vox.example", "help@example.com", "help@example.test", "help@vox.test", "help@vox.invalid", "help@localhost", "a b@vox.fr"]) {
  assert.equal(voxSupportGate(bad, null).length, 1, `support mutant caught: "${bad}"`);
  assert.equal(voxSupportGate(bad, PHONE).length, 1, `a placeholder address the pages would show is pending even with a number: "${bad}"`);
}
// The CLI reads the envs through the pages' own readers (lib/support-whatsapp.ts, lib/vox-support-email.ts).
assert.deepEqual(voxSupportGate(voxSupportEmail(), supportWhatsapp()), voxLaunchGates()["support contact"], "the CLI reads the real env");
assert.match(voxLaunchGates({})["support contact"][0], /neither SUPPORT_WHATSAPP nor VOX_SUPPORT_EMAIL/, "both unset → pending, the same message");
assert.match(voxLaunchGates({ VOX_SUPPORT_EMAIL: "Support <support@vox-mock.fr>" })["support contact"][0], /neither/, "env not one plain address, no number → pending (the pages show no link either)");
assert.match(voxLaunchGates({ SUPPORT_WHATSAPP: "not-a-number" })["support contact"][0], /neither/, "an invalid number, no address → pending");
assert.equal(voxLaunchGates({ VOX_SUPPORT_EMAIL: "support@example.com" })["support contact"].length, 1, "env set to a placeholder domain → pending");
assert.deepEqual(voxLaunchGates({ VOX_SUPPORT_EMAIL: " support@vox-mock.fr " })["support contact"], [], "a plausible address → passes");
assert.deepEqual(voxLaunchGates({ SUPPORT_WHATSAPP: ` +${PHONE} ` })["support contact"], [], "the WhatsApp number alone → passes");
assert.deepEqual(voxLaunchGates({ SUPPORT_WHATSAPP: PHONE, VOX_SUPPORT_EMAIL: "support@vox-mock.fr" })["support contact"], [], "both → passes");
assert.ok(!("support e-mail" in voxLaunchGates({})), "the gate is the contact gate now");
{
  const saved = { mail: process.env.VOX_SUPPORT_EMAIL, wa: process.env.SUPPORT_WHATSAPP };
  delete process.env.VOX_SUPPORT_EMAIL;
  process.env.SUPPORT_WHATSAPP = PHONE;
  assert.deepEqual(voxLaunchGates()["support contact"], [], "the CLI's default is process.env");
  for (const [k, v] of [["VOX_SUPPORT_EMAIL", saved.mail], ["SUPPORT_WHATSAPP", saved.wa]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
console.log("  ✓ support gate: either contact passes, neither / placeholder address pending");

// ── Indexing: placeholder noindex always; a real text follows SITE_INDEXABLE ──
const NOINDEX = { index: false, follow: false };
const INDEX = { index: true, follow: true };
for (const p of VOX_LEGAL_PAGES) {
  for (const l of VOX_LOCALES) {
    const one = empty();
    one[p][l] = mockText("i");
    const blank = empty();
    blank[p][l] = { sections: [{ paragraphs: [" "] }] };
    const cases: [string, VoxLegalContent, Record<string, string | undefined>, typeof NOINDEX | typeof INDEX][] = [
      ["null, unset", empty(), {}, NOINDEX],
      ["null, SITE_INDEXABLE=vox", empty(), { SITE_INDEXABLE: "vox" }, NOINDEX],
      ["blank text, SITE_INDEXABLE=vox", blank, { SITE_INDEXABLE: "vox" }, NOINDEX],
      ["text, unset", one, {}, NOINDEX],
      ["text, SITE_INDEXABLE=leads", one, { SITE_INDEXABLE: "leads" }, NOINDEX],
      ["text, SITE_INDEXABLE=vox", one, { SITE_INDEXABLE: "vox" }, INDEX],
    ];
    for (const [name, content, env, robots] of cases) {
      const m = voxLegalMetadata(p, l, content, env);
      assert.deepEqual(m.robots, robots, `${p} ${l}: ${name}`);
      assert.equal(m.title, VOX_MESSAGES[l].Vox.legal.pages[p].title);
    }
    // The other locale of a half-supplied page stays noindex even when vox is indexable.
    const other = VOX_LOCALES.find((x) => x !== l)!;
    assert.deepEqual(voxLegalMetadata(p, other, one, { SITE_INDEXABLE: "vox" }).robots, NOINDEX, `${p} ${other}: placeholder locale`);
  }
}
console.log("  ✓ indexing: null / blank → noindex always; text → noindex unless SITE_INDEXABLE=vox");

// The real content, today: reported, NOT failed (`npm run gate:vox` fails).
const gates = voxLaunchGates();
const pending = Object.values(gates).flat();
assert.deepEqual(gates["legal texts"], voxLegalGate(VOX_LEGAL, PLACEHOLDERS));
for (const [name, items] of Object.entries(gates)) if (items.length) console.log(`  … PENDING LAUNCH GATE (${name}): ${items.length} item(s); \`npm run gate:vox\` fails until resolved`);
// The CLI agrees with the gates: exit 1 while pending (one FAIL line per gate), 0 once complete.
const cli = spawnSync(path.join(ROOT, "node_modules", ".bin", "tsx"), [path.join(ROOT, "scripts", "gates", "run-vox-gates.ts")], { encoding: "utf8", cwd: ROOT });
assert.equal(cli.status, pending.length ? 1 : 0, `gate:vox exit code: ${cli.stderr}`);
if (pending.length) assert.match(cli.stderr, /VOX LAUNCH GATE FAILED/, "fails loudly");
for (const [name, items] of Object.entries(gates)) {
  if (items.length) assert.ok(cli.stderr.includes(`FAIL  ${name}`), `own FAIL line: ${name}`);
  else assert.ok(cli.stdout.includes(`PASS  ${name}`), `own PASS line: ${name}`);
}
console.log("  ✓ gate:vox exits 1 while pending, one line per gate");
console.log("vox-legal: all assertions passed");

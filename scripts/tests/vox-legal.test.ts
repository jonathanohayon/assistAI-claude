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
  voxLegalDate,
  voxLegalFieldsFor,
  voxLegalPageText,
  voxLegalStrings,
  type VoxLegalContent,
  type VoxLegalField,
  type VoxLegalTemplates,
} from "../../content/vox-legal";
import { VOX_LEGAL_CONFIG, type VoxLegalConfig } from "../../lib/vox-legal-config";
import { DEFAULT_CONNECTOR_EXTRA_MONTHLY } from "../../lib/connectors/price";
import { DEFAULT_PRODUCT_CATALOGUE } from "../../lib/product-catalogue";
import { TRIAL_COPY_VALUES } from "../../lib/trial-copy";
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
// MOCK: a "registered" publisher, every field set (mock values only).
const MOCK: VoxLegalConfig = {
  publisherName: "Société Exemple SAS",
  publisherStatus: "registered",
  legalForm: "société par actions simplifiée (exemple)",
  registrationNumber: "RCS Exemple 000 000 000",
  address: "1 rue de l'Exemple, 75000 Paris",
  publicationDirector: "Jeanne Exemple",
  governingLaw: { fr: "au droit exemplien", en: "Examplish law" },
  lastUpdated: "2026-12-10",
};
// MOCK_FORMING: the same publisher being incorporated: no form, number or address.
const MOCK_FORMING: VoxLegalConfig = { ...MOCK, publisherStatus: "in_formation", legalForm: null, registrationNumber: null, address: null };
const FIELDS = Object.keys(MOCK) as VoxLegalField[];
type Page = (typeof VOX_LEGAL_PAGES)[number];
const visible = (html: string) =>
  html
    .slice(html.indexOf("</h1>"))
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
const without = (base: VoxLegalConfig, field: VoxLegalField, value: unknown = null): VoxLegalConfig => ({ ...base, [field]: value });
const needed = (config: VoxLegalConfig, p: Page) => voxLegalFieldsFor(config, p);
// The rule, re-derived independently: a needed field unset → no text; all set → a text, no bracket.
const fieldSet = (c: VoxLegalConfig, f: VoxLegalField, l: VoxLocale) => {
  if (f === "publisherStatus") return c.publisherStatus === "in_formation" || c.publisherStatus === "registered";
  if (f === "lastUpdated") return voxLegalDate(c.lastUpdated, l) !== null;
  const v = f === "governingLaw" ? c.governingLaw?.[l] : c[f];
  return typeof v === "string" && v.trim() !== "" && !/[[\]]/.test(v);
};
const violations = (content: VoxLegalContent, config: VoxLegalConfig): string[] => {
  const out: string[] = [];
  for (const p of VOX_LEGAL_PAGES)
    for (const l of VOX_LOCALES) {
      const text = content[p][l];
      const ready = needed(config, p).every((f) => fieldSet(config, f, l));
      if (text && !ready) out.push(`${p} ${l}: text with a field unset`);
      if (!text && ready) out.push(`${p} ${l}: placeholder with every field set`);
      if (text && voxLegalStrings(text).some((x) => /[[\]]/.test(x))) out.push(`${p} ${l}: bracket left`);
    }
  return out;
};
const INCORPORATING = {
  fr: "société en cours de constitution. Son numéro d'immatriculation et l'adresse de son siège seront indiqués ici dès qu'elle sera immatriculée.",
  en: "a company being incorporated. Its registration number and the address of its registered office will be given here as soon as it is registered.",
};

// The fields each page needs, per status (what Jonathan's config must hold).
assert.deepEqual(VOX_LEGAL_FIELDS, {
  legal: {
    in_formation: ["publisherName", "publisherStatus", "publicationDirector"],
    registered: ["publisherName", "publisherStatus", "publicationDirector", "legalForm", "registrationNumber", "address"],
  },
  privacy: { in_formation: ["publisherName", "publisherStatus", "lastUpdated"], registered: ["publisherName", "publisherStatus", "lastUpdated"] },
  terms: { in_formation: ["lastUpdated", "governingLaw"], registered: ["lastUpdated", "governingLaw"] },
});
assert.ok(FIELDS.every((f) => VOX_LEGAL_PAGES.some((p) => VOX_LEGAL_FIELDS[p].registered.includes(f))), "every config field is used by a page");

// THE REAL CONFIG (07/12, VP: published in this deploy): every page, FR + EN, renders its full text,
// the date formatted per locale, the publisher being incorporated; no placeholder, no bracket.
assert.deepEqual(VOX_LEGAL_CONFIG, {
  publisherName: "aitamara",
  publisherStatus: "in_formation",
  legalForm: null,
  registrationNumber: null,
  address: null,
  publicationDirector: "Jonathan Ohayon",
  governingLaw: { fr: "au droit français", en: "French law" },
  lastUpdated: "2026-12-07",
});
assert.deepEqual(VOX_LEGAL, voxLegalContent(VOX_LEGAL_CONFIG));
assert.deepEqual(violations(VOX_LEGAL, VOX_LEGAL_CONFIG), []);
assert.deepEqual(voxLegalGate(VOX_LEGAL, PLACEHOLDERS), [], "the launch gate's legal texts pass on the real config");
const REAL_VALUES: Record<Page, Record<VoxLocale, string[]>> = {
  legal: {
    fr: [`est édité par aitamara, ${INCORPORATING.fr}`, "Jonathan Ohayon."],
    en: [`is published by aitamara, ${INCORPORATING.en}`, "Jonathan Ohayon."],
  },
  privacy: {
    fr: ["Dernière mise à jour : 7 décembre 2026.", "aitamara, société en cours de constitution et éditeur de Vox Tamara, est responsable des données décrites ici."],
    en: ["Last updated: 7 December 2026.", "aitamara, a company being incorporated and publisher of Vox Tamara, is responsible for the data described here."],
  },
  terms: {
    fr: ["Dernière mise à jour : 7 décembre 2026.", "Ces conditions sont soumises au droit français, et les litiges relèvent des tribunaux français compétents, sous réserve des règles impératives qui vous protègent."],
    en: ["Last updated: 7 December 2026.", "These terms are governed by French law, and disputes fall within the jurisdiction of the competent French courts, subject to the mandatory rules that protect you."],
  },
};
for (const p of VOX_LEGAL_PAGES) {
  for (const l of VOX_LOCALES) {
    // The real default content, through the page's own component.
    const html = renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(LegalContent, { locale: l, page: p })));
    const text = visible(html);
    assert.match(html, /data-legal-state="text"/, `${p} ${l}: the real text renders`);
    assert.ok(!text.includes(placeholder(l)), `${p} ${l}: no « ${placeholder(l)} »`);
    assert.ok(!/[[\]]/.test(text), `${p} ${l}: no bracket`);
    for (const v of REAL_VALUES[p][l]) assert.ok(text.includes(v), `${p} ${l}: shows "${v.slice(0, 60)}"`);
    assert.ok(!/immatriculée sous le numéro|registered under number|null|undefined/.test(text), `${p} ${l}: no registered-company sentence, no empty value`);
  }
}
console.log("  ✓ the real config: every page FR + EN renders its full text, dated 7 December 2026, no placeholder, no bracket");

// in_formation vs registered.
{
  const forming = voxLegalContent(MOCK_FORMING);
  const registered = voxLegalContent(MOCK);
  assert.deepEqual(violations(forming, MOCK_FORMING), []);
  assert.deepEqual(violations(registered, MOCK), []);
  for (const l of VOX_LOCALES) {
    const f = voxLegalStrings(forming.legal[l]!).join("\n");
    const r = voxLegalStrings(registered.legal[l]!).join("\n");
    // in_formation: the « seront indiqués ici » sentence, no number or address (even when set).
    assert.ok(f.includes(INCORPORATING[l]), `${l}: in_formation → the incorporation sentence`);
    const formingButSet = voxLegalStrings(voxLegalContent({ ...MOCK, publisherStatus: "in_formation" }).legal[l]!).join("\n");
    assert.ok(!formingButSet.includes("RCS Exemple") && !formingButSet.includes("1 rue de l'Exemple"), `${l}: in_formation never shows a number or an address`);
    // registered: the number + address replace it.
    assert.ok(!r.includes(INCORPORATING[l]), `${l}: registered → no incorporation sentence`);
    for (const v of ["Société Exemple SAS", "société par actions simplifiée (exemple)", "RCS Exemple 000 000 000", "1 rue de l'Exemple, 75000 Paris"]) assert.ok(r.includes(v), `${l}: registered shows "${v}"`);
    // registered with a number / address / form unset → the legal notice falls back; the others keep their text.
    for (const f2 of ["registrationNumber", "address", "legalForm"] as const) {
      const c = voxLegalContent(without(MOCK, f2));
      assert.equal(c.legal[l], null, `${l}: registered without ${f2} → placeholder`);
      assert.ok(c.privacy[l] && c.terms[l], `${l}: registered without ${f2} → privacy and terms keep their text`);
    }
    // The privacy sentence follows the status too.
    assert.ok(voxLegalStrings(registered.privacy[l]!).join("\n").includes(l === "fr" ? "Société Exemple SAS, éditeur de Vox Tamara, est responsable" : "Société Exemple SAS, publisher of Vox Tamara, is responsible"));
  }
}
console.log("  ✓ in_formation: the « seront indiqués ici » sentence, no number/address required; registered: both required and shown");

// A complete (mock) config → each page shows its text, the mock values, no bracket, no placeholder.
const MOCK_VALUES: Record<Page, Record<VoxLocale, string[]>> = {
  legal: {
    fr: ["Société Exemple SAS", "société par actions simplifiée (exemple)", "RCS Exemple 000 000 000", "1 rue de l'Exemple, 75000 Paris", "Jeanne Exemple"],
    en: ["Société Exemple SAS", "société par actions simplifiée (exemple)", "RCS Exemple 000 000 000", "1 rue de l'Exemple, 75000 Paris", "Jeanne Exemple"],
  },
  privacy: { fr: ["Société Exemple SAS", "10 décembre 2026"], en: ["Société Exemple SAS", "10 December 2026"] },
  terms: { fr: ["10 décembre 2026", "soumises au droit exemplien"], en: ["10 December 2026", "governed by Examplish law"] },
};
const mockContent = voxLegalContent(MOCK);
assert.deepEqual(voxLegalGate(mockContent, PLACEHOLDERS), [], "the texts carry no draft marker (the launch gate passes on a complete config)");
for (const p of VOX_LEGAL_PAGES) {
  for (const l of VOX_LOCALES) {
    const html = render(l, p, mockContent);
    const text = visible(html);
    assert.match(html, /data-legal-state="text"/, `${p} ${l}: text`);
    assert.ok(!/[[\]]/.test(text), `${p} ${l}: no bracket on the page`);
    assert.ok(!text.includes(placeholder(l)), `${p} ${l}: no placeholder`);
    for (const v of MOCK_VALUES[p][l]) assert.ok(text.includes(v), `${p} ${l}: shows "${v}"`);
  }
  // EN is the same structure as FR (sections, paragraphs, list items, the contact link).
  const shape = (l: VoxLocale) => mockContent[p][l]!.sections.map((s) => [Boolean(s.heading), s.paragraphs.length, s.items?.length ?? 0, s.contact ?? ""]);
  assert.deepEqual(shape("en"), shape("fr"), `${p}: EN mirrors FR`);
  // Each page's declared fields suffice, per status: only those set → the text (no hidden bracket).
  for (const base of [MOCK, MOCK_FORMING]) {
    const only = Object.fromEntries(FIELDS.map((f) => [f, needed(base, p).includes(f) ? base[f] : null])) as VoxLegalConfig;
    for (const l of VOX_LOCALES) assert.ok(voxLegalPageText(only, p, l), `${p} ${l} ${base.publisherStatus}: its own fields are enough`);
  }
}
console.log("  ✓ publisher config: complete mock → full text, mock values, no bracket");

// One field unset (null, blank, or itself a bracket) → every page needing it falls back; the others keep their text.
for (const base of [MOCK, MOCK_FORMING]) {
  for (const f of FIELDS) {
    for (const bad of [null, "   ", "[À COMPLÉTER]"]) {
      const config = f === "governingLaw" ? without(base, f, bad === null ? null : { fr: bad, en: bad }) : without(base, f, bad);
      const content = voxLegalContent(config);
      const what = `${base.publisherStatus}, ${f}=${JSON.stringify(bad)}`;
      assert.deepEqual(violations(content, config), [], what);
      for (const p of VOX_LEGAL_PAGES) {
        for (const l of VOX_LOCALES) {
          const needs = needed(base, p).includes(f);
          assert.equal(content[p][l] === null, needs, `${what}: ${p} ${l} ${needs ? "placeholder" : "text"}`);
          if (needs) assert.match(render(l, p, content), /data-legal-state="placeholder"/);
        }
      }
    }
  }
}
// A malformed date is unset (as is lastUpdated null: every dated page waits); a law set in one locale only → that locale only.
for (const d of [null, "10/12/2026", "2026-02-30", "2026-12-1"]) {
  const c = voxLegalContent({ ...VOX_LEGAL_CONFIG, lastUpdated: d });
  assert.ok(c.terms.fr === null && c.privacy.en === null && c.legal.fr !== null, `date ${JSON.stringify(d)} unset → privacy + terms wait, the legal notice does not`);
}
{
  const c = voxLegalContent({ ...MOCK, governingLaw: { fr: "au droit exemplien", en: null } });
  assert.ok(c.terms.fr && c.terms.en === null, "governing law per locale");
  assert.equal(voxLegalContent({ ...MOCK, publisherStatus: "dissolved" as never }).legal.fr, null, "an unknown status is unset");
}
console.log("  ✓ one field unset (null / blank / bracket / bad date / bad status) → the pages needing it show the placeholder");

// The « Nous écrire » link: the live support contact (props from the page's server), never a dead link.
{
  const WA_URL = "https://wa.me/15550000000?text=mock";
  const links = (l: VoxLocale, p: Page, contact: { email: string | null; waUrl: string | null }) =>
    [...renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(LegalContent, { locale: l, page: p, contact }))).matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g)]
      .filter((m) => /data-support/.test(m[0]))
      .map((m) => [m[1].replace(/&amp;/g, "&"), m[2]]);
  for (const l of VOX_LOCALES) {
    const words = l === "fr" ? "Nous écrire" : "Write to us";
    // None set → no link anywhere, the sentences stay plain text.
    for (const p of VOX_LEGAL_PAGES) assert.deepEqual(links(l, p, { email: null, waUrl: null }), [], `${p} ${l}: no contact → no link`);
    // WhatsApp set → every « Nous écrire » is the WhatsApp link (legal: 1, privacy: 2; terms: none).
    assert.deepEqual(links(l, "legal", { email: null, waUrl: WA_URL }), [[WA_URL, words]]);
    assert.deepEqual(links(l, "privacy", { email: null, waUrl: WA_URL }), [[WA_URL, words], [WA_URL, words]]);
    assert.deepEqual(links(l, "terms", { email: null, waUrl: WA_URL }), []);
    // E-mail only → privacy links the mailto; the legal notice says "par WhatsApp", so no link there.
    const mail = links(l, "privacy", { email: "support@vox-mock.fr", waUrl: null });
    assert.equal(mail.length, 2);
    assert.ok(mail.every(([href, w]) => href.startsWith("mailto:support@vox-mock.fr?subject=") && w === words), `${l}: privacy → mailto`);
    assert.deepEqual(links(l, "legal", { email: "support@vox-mock.fr", waUrl: null }), [], `${l}: the WhatsApp sentence never links an e-mail`);
    // Both → the WhatsApp first.
    assert.deepEqual(links(l, "legal", { email: "support@vox-mock.fr", waUrl: WA_URL }), [[WA_URL, words]]);
    // The text around the link is unchanged.
    const html = renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(LegalContent, { locale: l, page: "legal", contact: { email: null, waUrl: WA_URL } })));
    const flat = html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"');
    assert.ok(flat.includes(l === "fr" ? "depuis le lien « Nous écrire » présent sur le site." : 'from the "Write to us" link on the website.'));
  }
}
console.log("  ✓ « Nous écrire »: the WhatsApp (else the e-mail where allowed) link, plain text while no contact");

// The FR text is the VP's draft, verbatim (a few exact sentences per page, on the real config).
const frText = (p: Page) => voxLegalStrings(VOX_LEGAL[p].fr!).join("\n");
const PINNED: Record<Page, string[]> = {
  legal: [
    "Le site vox.aitamara.com (« Vox Tamara ») est édité par aitamara, société en cours de constitution. Son numéro d'immatriculation et l'adresse de son siège seront indiqués ici dès qu'elle sera immatriculée.",
    "Jonathan Ohayon.",
    "Vous pouvez nous écrire par WhatsApp depuis le lien « Nous écrire » présent sur le site.",
    "Le site et sa base de données sont hébergés par Railway Corporation, sur des serveurs situés dans l'Union européenne (Pays-Bas).",
    "Votre agent, son code et ses contenus restent les vôtres.",
  ],
  privacy: [
    "aitamara, société en cours de constitution et éditeur de Vox Tamara, est responsable des données décrites ici. Pour toute question ou demande : le lien « Nous écrire » du site.",
    "Les mots de passe ne sont jamais stockés en clair : ils sont hachés. Les secrets de vos agents sont chiffrés au repos.",
    "À ce jour : Railway (hébergement du site, du moteur d'appels et de la base de données, aux Pays-Bas) ;",
    "Nous ne conservons pas l'enregistrement audio des appels : seule la transcription est gardée.",
    "Il n'utilise ni cookie publicitaire ni outil de mesure d'audience tiers.",
    "Dernière mise à jour : 7 décembre 2026.",
  ],
  terms: [
    "Un essai de 14 jours ou de 100 minutes d'appel, au premier des deux atteint, avec un agent et son numéro, sans carte bancaire.",
    "49 € par mois pour le premier agent et son numéro ; 19 € par mois pour chaque agent supplémentaire, numéro compris.",
    "Le service est fourni en l'état.",
    "Ces conditions sont soumises au droit français, et les litiges relèvent des tribunaux français compétents, sous réserve des règles impératives qui vous protègent.",
  ],
};
for (const p of VOX_LEGAL_PAGES) for (const sentence of PINNED[p]) assert.ok(frText(p).includes(sentence), `${p} FR verbatim: "${sentence.slice(0, 50)}…"`);
assert.ok(!/courrier|by post|a letter/.test(voxLegalStrings(VOX_LEGAL.legal.fr!).concat(voxLegalStrings(VOX_LEGAL.privacy.fr!), voxLegalStrings(VOX_LEGAL.legal.en!), voxLegalStrings(VOX_LEGAL.privacy.en!)).join(" ")), "no postal contact (07/12)");
assert.ok(voxLegalStrings(VOX_LEGAL.privacy.en!).join("\n").includes("Your agents' secrets are encrypted at rest."), "EN keeps the claim as is");
// The figures typed in the terms are today's defaults (a change there must change the terms too).
{
  const connect = DEFAULT_PRODUCT_CATALOGUE.connect.EUR;
  assert.equal(connect.monthly, 49, "terms: 49 € = the vox base price");
  assert.equal(DEFAULT_CONNECTOR_EXTRA_MONTHLY.EUR, 19, "terms: 19 € = the extra agent price");
  assert.deepEqual([TRIAL_COPY_VALUES.days, TRIAL_COPY_VALUES.minutes], [14, 100], "terms: 14 days / 100 minutes = the trial");
}
// The templates name "aitamara" only in the site's address: the publisher's name comes from the config (vox-pages pins the exception).
for (const p of VOX_LEGAL_PAGES)
  for (const l of VOX_LOCALES) {
    const s = voxLegalStrings(voxLegalContent({ ...MOCK_FORMING, publisherName: "Éditeur Mock" })[p][l]!).join(" ");
    assert.equal((s.match(/aitamara/gi) ?? []).length, (s.match(/vox\.aitamara\.com/g) ?? []).length, `${p} ${l}: aitamara only in vox.aitamara.com`);
  }
console.log("  ✓ FR text = the drafts' wording (pinned sentences), EN keeps the claims, terms' figures = the defaults");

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
  const config = without(MOCK, "publisherName");
  const shown = voxLegalContent(config);
  shown.privacy.fr = mockContent.privacy.fr;
  assert.ok(violations(shown, config).some((v) => v.includes("field unset")), "mutant caught: text with a field unset");
  const forgetful = { ...VOX_LEGAL_FIELDS, legal: { ...VOX_LEGAL_FIELDS.legal, registered: VOX_LEGAL_FIELDS.legal.registered.filter((f) => f !== "registrationNumber") } };
  assert.equal(voxLegalPageText(without(MOCK, "registrationNumber"), "legal", "fr", VOX_LEGAL_TEXTS, forgetful), null, "mutant: forgotten field → placeholder");
  // 3. A text withheld although every field is set is flagged too.
  const hidden = voxLegalContent(MOCK);
  hidden.terms.en = null;
  assert.ok(violations(hidden, MOCK).some((v) => v.includes("placeholder with every field set")), "mutant caught: text withheld");
}
console.log("  ✓ mutants: a bracket on a set page, a text with a field unset, a forgotten field, a text withheld");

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

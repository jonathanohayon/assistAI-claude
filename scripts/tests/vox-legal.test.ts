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
import { readFileSync } from "node:fs";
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
import receptionEn from "../../messages/en.json";
import receptionFr from "../../messages/fr.json";
import { formatVoxMoney, voxPricing, type VoxPricing, type VoxPricingRow } from "../../components/vox/pricing";
import { defaultProductCatalogue } from "../../lib/product-catalogue";
import { TRIAL_COPY_VALUES } from "../../lib/trial-copy";
import { typedPriceOffenders } from "./lib/vox-source-rules";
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
  governingLaw: { fr: "au droit exemplien", en: "Examplish law" },
  lastUpdated: "2026-12-10",
  privacyLastUpdated: "2026-12-11",
};
// MOCK_FORMING: the same publisher, status "in_formation": no form, number or address.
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
  if (f === "lastUpdated" || f === "privacyLastUpdated") return voxLegalDate(c[f], l) !== null;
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
// The publisher statement (approved wording, 10/12): the reception messages' Footer.publisher,
// the same sentence as aitamara.com's footer; it replaced the « en cours de constitution »
// sentence and the publication-director section (scripts/tests/legal-publisher.test.ts pins it).
const PUBLISHER: Record<VoxLocale, string> = { fr: receptionFr.Footer.publisher, en: receptionEn.Footer.publisher };
// The privacy page's controller sentence (approved wording, 10/12): LegalNotice.controller.
const CONTROLLER: Record<VoxLocale, string> = { fr: receptionFr.LegalNotice.controller, en: receptionEn.LegalNotice.controller };
const INCORPORATING = /en cours de constitution|being incorporated|Directeur de la publication|Publication director/;

// The fields each page needs, per status (what Jonathan's config must hold).
assert.deepEqual(VOX_LEGAL_FIELDS, {
  legal: {
    in_formation: ["publisherName", "publisherStatus"],
    registered: ["publisherName", "publisherStatus", "legalForm", "registrationNumber", "address"],
  },
  privacy: { in_formation: ["publisherName", "publisherStatus", "privacyLastUpdated"], registered: ["publisherName", "publisherStatus", "privacyLastUpdated"] },
  terms: { in_formation: ["lastUpdated", "governingLaw"], registered: ["lastUpdated", "governingLaw"] },
});
assert.ok(FIELDS.every((f) => VOX_LEGAL_PAGES.some((p) => VOX_LEGAL_FIELDS[p].registered.includes(f))), "every config field is used by a page");

// THE REAL CONFIG (07/12, VP: published in this deploy): every page, FR + EN, renders its full text,
// the date formatted per locale, status "in_formation"; no placeholder, no bracket.
assert.deepEqual(VOX_LEGAL_CONFIG, {
  publisherName: "aitamara",
  publisherStatus: "in_formation",
  legalForm: null,
  registrationNumber: null,
  address: null,
  governingLaw: { fr: "au droit français", en: "French law" },
  lastUpdated: "2026-12-07",
  privacyLastUpdated: "2026-12-15",
});
assert.deepEqual(VOX_LEGAL, voxLegalContent(VOX_LEGAL_CONFIG));
assert.deepEqual(violations(VOX_LEGAL, VOX_LEGAL_CONFIG), []);
assert.deepEqual(voxLegalGate(VOX_LEGAL, PLACEHOLDERS), [], "the launch gate's legal texts pass on the real config");
const REAL_VALUES: Record<Page, Record<VoxLocale, string[]>> = {
  legal: {
    fr: [PUBLISHER.fr],
    en: [PUBLISHER.en],
  },
  privacy: {
    fr: ["Dernière mise à jour : 15 décembre 2026.", `${CONTROLLER.fr} Pour toute question ou demande : le lien « Nous écrire » du site.`],
    en: ["Last updated: 15 December 2026.", `${CONTROLLER.en} For any question or request: the "Write to us" link on the website.`],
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
console.log("  ✓ the real config: every page FR + EN renders its full text, privacy dated 15 December 2026, terms 7 December 2026, no placeholder, no bracket");

// in_formation vs registered.
{
  const forming = voxLegalContent(MOCK_FORMING);
  const registered = voxLegalContent(MOCK);
  assert.deepEqual(violations(forming, MOCK_FORMING), []);
  assert.deepEqual(violations(registered, MOCK), []);
  for (const l of VOX_LOCALES) {
    const f = voxLegalStrings(forming.legal[l]!).join("\n");
    const r = voxLegalStrings(registered.legal[l]!).join("\n");
    // in_formation: the approved publisher sentence, no director, no number or address (even when set).
    assert.ok(f.split("\n").includes(PUBLISHER[l]), `${l}: in_formation → the approved publisher sentence`);
    assert.doesNotMatch(f, INCORPORATING, `${l}: in_formation → no incorporation sentence, no director line`);
    const formingButSet = voxLegalStrings(voxLegalContent({ ...MOCK, publisherStatus: "in_formation" }).legal[l]!).join("\n");
    assert.ok(!formingButSet.includes("RCS Exemple") && !formingButSet.includes("1 rue de l'Exemple"), `${l}: in_formation never shows a number or an address`);
    // registered: the number + address replace it.
    assert.ok(!r.includes(PUBLISHER[l]), `${l}: registered → the registered-company sentence instead`);
    assert.doesNotMatch(r, INCORPORATING, `${l}: registered → no incorporation sentence, no director line`);
    for (const v of ["Société Exemple SAS", "société par actions simplifiée (exemple)", "1 rue de l'Exemple, 75000 Paris"]) assert.ok(r.includes(v), `${l}: registered shows "${v}"`);
    assert.ok(!r.includes("RCS Exemple"), `${l}: registered never shows the registration number (VP 10/12)`);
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
console.log("  ✓ in_formation: the approved publisher sentence, no number/address required; registered: both required and shown");

// A complete (mock) config → each page shows its text, the mock values, no bracket, no placeholder.
const MOCK_VALUES: Record<Page, Record<VoxLocale, string[]>> = {
  legal: {
    fr: ["Société Exemple SAS", "société par actions simplifiée (exemple)", "1 rue de l'Exemple, 75000 Paris"],
    en: ["Société Exemple SAS", "société par actions simplifiée (exemple)", "1 rue de l'Exemple, 75000 Paris"],
  },
  // Each page reads its own date: privacy 11 December (privacyLastUpdated), terms 10 December (lastUpdated).
  privacy: { fr: ["Société Exemple SAS", "11 décembre 2026"], en: ["Société Exemple SAS", "11 December 2026"] },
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

// VP 10/12: the registration number is never rendered (a sole proprietor's number is a
// personal identifier). Behavioural: status "registered" with a PLANTED number → absent
// from every page, every locale, through the page's own component; mutant: a template
// that reads the field again → the number shows (the sensor sees it).
{
  const PLANTED = "516000000";
  const planted: VoxLegalConfig = { ...MOCK, registrationNumber: PLANTED };
  const content = voxLegalContent(planted);
  for (const p of VOX_LEGAL_PAGES)
    for (const l of VOX_LOCALES) {
      const html = render(l, p, content);
      assert.match(html, /data-legal-state="text"/, `${p} ${l}: the registered text renders`);
      assert.ok(!html.includes(PLANTED), `${p} ${l}: the planted registration number is absent`);
    }
  const readsIt: VoxLegalTemplates = {
    ...VOX_LEGAL_TEXTS,
    legal: { ...VOX_LEGAL_TEXTS.legal, fr: (f, pr) => ({ sections: [...VOX_LEGAL_TEXTS.legal.fr(f, pr).sections, { paragraphs: [`Numéro ${f.registrationNumber}.`] }] }) },
  };
  assert.ok(render("fr", "legal", voxLegalContent(planted, readsIt)).includes(PLANTED), "mutant caught: the field re-added to the render shows the number");
}
console.log("  ✓ registered + a planted registration number → absent from every page and locale (mutant: re-added → seen)");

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
// A malformed date is unset (a null date: its page waits); each page reads its own date; a law set in one locale only → that locale only.
for (const d of [null, "10/12/2026", "2026-02-30", "2026-12-1"]) {
  const c = voxLegalContent({ ...VOX_LEGAL_CONFIG, lastUpdated: d });
  assert.ok(c.terms.fr === null && c.privacy.en !== null && c.legal.fr !== null, `terms date ${JSON.stringify(d)} unset → the terms wait, privacy and the legal notice do not`);
  const q = voxLegalContent({ ...VOX_LEGAL_CONFIG, privacyLastUpdated: d });
  assert.ok(q.privacy.en === null && q.terms.fr !== null && q.legal.fr !== null, `privacy date ${JSON.stringify(d)} unset → privacy waits, the terms and the legal notice do not`);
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

// The privacy page's sentences checked against tamaraVlad's vox-call-retention notes (VP 15/12):
// each new sentence, FR + EN, verbatim, with the sentence it replaced (its mutant: put back → caught).
type Revised = { what: string; fr: string; en: string; oldFr: string; oldEn: string };
const PRIVACY_REVISED: Revised[] = [
  {
    what: "calls: no audio, kept until the account is deleted, the recap, the Sheet row, the confirmation",
    fr: "Nous ne gardons pas d'enregistrement audio des appels. Ces données sont gardées tant que votre compte existe. Un récapitulatif peut vous être envoyé (WhatsApp, e-mail) et une ligne ajoutée à votre Google Sheet si vous l'avez connecté. Après un rendez-vous pris pendant l'appel, une confirmation peut être envoyée à l'appelant par WhatsApp.",
    en: "We do not keep audio recordings of calls. This data is kept for as long as your account exists. A recap may be sent to you (WhatsApp, e-mail) and a row added to your Google Sheet if you connected one. After an appointment booked during the call, a confirmation may be sent to the caller on WhatsApp.",
    oldFr: "Nous ne conservons pas l'enregistrement audio des appels : seule la transcription est gardée.",
    oldEn: "We do not keep the audio recording of calls: only the transcript is kept.",
  },
  {
    what: "usage: what events hold",
    fr: " : les minutes consommées, et les événements techniques nécessaires au fonctionnement et à la sécurité : les horaires et durées des appels, leur coût, une empreinte du numéro de l'appelant et ses quatre derniers chiffres, les connexions et les erreurs.",
    en: ": the minutes used, and the technical events needed for operation and security: the times and durations of calls, their cost, a fingerprint of the caller's number and its last four digits, sign-ins and errors.",
    oldFr: " : les minutes consommées, les événements techniques nécessaires au fonctionnement et à la sécurité (connexions, erreurs).",
    oldEn: ": the minutes used, the technical events needed for operation and security (sign-ins, errors).",
  },
  {
    what: "providers: the list's lead",
    fr: "Les prestataires nécessaires au service, chacun pour sa part :",
    en: "The providers the service needs, each for its own part:",
    oldFr: "Uniquement les prestataires nécessaires au service, chacun pour sa part :",
    oldEn: "Only the providers the service needs, each for its own part:",
  },
  {
    what: "providers: Twilio carries the WhatsApp messages",
    fr: "Twilio (numéros, acheminement téléphonique et messages WhatsApp)",
    en: "Twilio (numbers, telephone routing and WhatsApp messages)",
    oldFr: "Twilio (numéros et acheminement téléphonique)",
    oldEn: "Twilio (numbers and telephone routing)",
  },
  {
    what: "providers: Google for the Sheet",
    fr: "Resend (e-mails) ; Google (votre Google Sheet, si vous l'avez connecté) ; Cloudflare",
    en: "Resend (e-mails); Google (your Google Sheet, if you connected one); Cloudflare",
    oldFr: "Resend (e-mails) ; Cloudflare",
    oldEn: "Resend (e-mails); Cloudflare",
  },
  {
    what: "what the customer's agent receives each turn",
    fr: "À chaque tour de parole, votre propre agent reçoit, à l'adresse que vous nous avez donnée, la question de l'appelant, ce que l'appelant a dit et les derniers échanges de la conversation.",
    en: "At each turn of the conversation, your own agent receives, at the address you gave us, the caller's question, what the caller said and the last turns of the conversation.",
    oldFr: "Votre propre agent reçoit la question de l'appelant à l'adresse que vous nous avez donnée.",
    oldEn: "Your own agent receives the caller's question at the address you gave us.",
  },
  {
    // DECLARED EDIT 18/12: the payment / number records sentence now sits between the traces and the events.
    what: "after deletion: the two traces, then the events",
    fr: "Après la suppression du compte, subsistent : une empreinte de votre adresse e-mail, qui ne permet pas de la relire, afin qu'un essai gratuit ne soit accordé qu'une fois par adresse ; le registre technique des numéros de téléphone attribués puis rendus. Subsistent également les enregistrements de vos paiements et de vos numéros (montants, dates, références de transaction, formule et période, identifiants de commande et de numéro). Ils ne contiennent ni votre nom, ni votre adresse e-mail, ni votre adresse postale, ni votre carte bancaire. Des événements techniques subsistent aussi ; ils peuvent encore contenir le numéro de la ligne, une empreinte du numéro de l'appelant et ses quatre derniers chiffres et, pour un rendez-vous ou une commande, le nom saisi.",
    en: "After the account is deleted, these remain: a fingerprint of your e-mail address, which cannot be read back, so that a free trial is granted once per address; the technical register of the phone numbers assigned and then released. Your payment and number records also remain (amounts, dates, transaction references, plan and period, order and number identifiers). They contain no name, e-mail address, postal address or bank card. Technical events also remain; they may still contain the line's number, a fingerprint of the caller's number and its last four digits and, for an appointment or an order, the name entered.",
    oldFr: "Trois traces subsistent, sans lien avec votre identité : une empreinte irréversible de votre adresse e-mail (elle ne permet pas de la relire), afin qu'un essai gratuit ne soit accordé qu'une fois par adresse ; le registre technique des numéros de téléphone attribués puis rendus ; des événements techniques détachés de votre compte.",
    oldEn: "Three traces remain, with no link to your identity: an irreversible fingerprint of your e-mail address (it cannot be read back), so that a free trial is granted only once per address; the technical register of the phone numbers assigned and then released; technical events detached from your account.",
  },
  {
    // VP 18/12, with tamaraVlad's PR 1 + PR 2 (payment and number records survive a deletion; HYP's raw reply nulled).
    what: "after deletion: payment and number records, and what they don't contain",
    fr: "Subsistent également les enregistrements de vos paiements et de vos numéros (montants, dates, références de transaction, formule et période, identifiants de commande et de numéro). Ils ne contiennent ni votre nom, ni votre adresse e-mail, ni votre adresse postale, ni votre carte bancaire.",
    en: "Your payment and number records also remain (amounts, dates, transaction references, plan and period, order and number identifiers). They contain no name, e-mail address, postal address or bank card.",
    oldFr: "",
    oldEn: "",
  },
  {
    what: "security: passwords",
    fr: "Les mots de passe ne sont pas stockés en clair : ils sont hachés.",
    en: "Passwords are not stored in plain text: they are hashed.",
    oldFr: "Les mots de passe ne sont jamais stockés en clair : ils sont hachés.",
    oldEn: "Passwords are never stored in plain text: they are hashed.",
  },
];
// The wordings this replaced on 15/12 before VP's edits (the double list in the calls item, the counted
// traces, « irréversible »): each put back → caught too.
const PRIVACY_SUPERSEDED: { what: string; locale: VoxLocale; now: string; then: string }[] = [
  { what: PRIVACY_REVISED[0].what, locale: "fr", now: "Ces données sont gardées tant que votre compte existe.", then: "Pour chaque appel, nous gardons sa transcription écrite, son résumé, le numéro de l'appelant, sa date et sa durée, tant que votre compte existe." },
  { what: PRIVACY_REVISED[0].what, locale: "en", now: "This data is kept for as long as your account exists.", then: "For each call, we keep its written transcript, its summary, the caller's number, its date and its duration, for as long as your account exists." },
  { what: PRIVACY_REVISED[6].what, locale: "fr", now: PRIVACY_REVISED[6].fr, then: "Deux traces subsistent : une empreinte irréversible de votre adresse e-mail (elle ne permet pas de la relire), afin qu'un essai gratuit ne soit accordé qu'une fois par adresse ; le registre technique des numéros de téléphone attribués puis rendus. Après la suppression du compte, des événements techniques subsistent ; ils peuvent encore contenir le numéro de la ligne, une empreinte du numéro de l'appelant et, pour un rendez-vous ou une commande, le nom saisi." },
  { what: PRIVACY_REVISED[6].what, locale: "en", now: PRIVACY_REVISED[6].en, then: "Two traces remain: an irreversible fingerprint of your e-mail address (it cannot be read back), so that a free trial is granted once per address; the technical register of the phone numbers assigned and then released. After the account is deleted, technical events remain; they may still contain the line's number, a fingerprint of the caller's number and, for an appointment or an order, the name entered." },
];
const PRIVACY_RETENTION = { fr: PRIVACY_REVISED[0].fr, en: PRIVACY_REVISED[0].en };
// Claims the page may not make (false today, or absolute): FR phrases, EN phrases; EN "only" is
// banned as a claim, not in "only if".
const BANNED_FR = ["seule la transcription", "sans lien avec votre identité", "détachés de votre compte", "ni vos mots", "jamais", "seulement", "uniquement"];
const BANNED_EN: [string, RegExp][] = [
  ["only the transcript", /only the transcript/i],
  ["with no link to your identity", /with no link to your identity/i],
  ["detached from your account", /detached from your account/i],
  ["never", /\bnever\b/i],
  ["only", /\bonly\b(?! if\b)/i],
];
const privacyProblems = (fr: string, en: string): string[] => {
  const out: string[] = [];
  for (const r of PRIVACY_REVISED) {
    if (!fr.includes(r.fr)) out.push(`fr: ${r.what}: missing`);
    if (!en.includes(r.en)) out.push(`en: ${r.what}: missing`);
  }
  for (const b of BANNED_FR) if (fr.toLowerCase().includes(b)) out.push(`fr claim: « ${b} »`);
  for (const [name, re] of BANNED_EN) if (re.test(en)) out.push(`en claim: "${name}"`);
  return out;
};
{
  const fr = voxLegalStrings(VOX_LEGAL.privacy.fr!).join("\n");
  const en = voxLegalStrings(VOX_LEGAL.privacy.en!).join("\n");
  assert.deepEqual(privacyProblems(fr, en), [], "the privacy page states every revised sentence and none of the banned claims");
  // Mutants: each old sentence back (FR and EN alone) → caught.
  for (const r of PRIVACY_REVISED) {
    assert.ok(privacyProblems(fr.replace(r.fr, r.oldFr), en).includes(`fr: ${r.what}: missing`), `fr mutant caught: ${r.what}`);
    assert.ok(privacyProblems(fr, en.replace(r.en, r.oldEn)).includes(`en: ${r.what}: missing`), `en mutant caught: ${r.what}`);
  }
  for (const m of PRIVACY_SUPERSEDED) {
    const got = m.locale === "fr" ? privacyProblems(fr.replace(m.now, m.then), en) : privacyProblems(fr, en.replace(m.now, m.then));
    assert.ok(got.includes(`${m.locale}: ${m.what}: missing`), `${m.locale} superseded wording caught: ${m.then.slice(0, 40)}`);
  }
  // The old retention sentence back is ALSO caught as a claim, in both locales.
  const r0 = PRIVACY_REVISED[0];
  assert.ok(privacyProblems(fr.replace(r0.fr, r0.oldFr), en.replace(r0.en, r0.oldEn)).includes("fr claim: « seule la transcription »"));
  assert.ok(privacyProblems(fr.replace(r0.fr, r0.oldFr), en.replace(r0.en, r0.oldEn)).includes('en claim: "only the transcript"'));
  // Presence control: each banned phrase, appended alone to the real page, is caught on its own; "only if" is not a claim.
  for (const b of BANNED_FR) assert.deepEqual(privacyProblems(`${fr}\n${b}`, en), [`fr claim: « ${b} »`], `the check sees « ${b} »`);
  for (const [name] of BANNED_EN) {
    const got = privacyProblems(fr, `${en}\n${name}`);
    assert.ok(got.includes(`en claim: "${name}"`), `the check sees "${name}"`);
  }
  assert.deepEqual(privacyProblems(fr, `${en}\nonly if you connected one`), [], '"only if" is not a claim');
}
console.log("  ✓ privacy: every revised sentence (VP 15/12) FR + EN, none of the banned claims; each old sentence back is caught");

// The FR text is the VP's draft, verbatim (a few exact sentences per page, on the real config).
const frText = (p: Page) => voxLegalStrings(VOX_LEGAL[p].fr!).join("\n");
const PINNED: Record<Page, string[]> = {
  legal: [
    PUBLISHER.fr,
    "Vous pouvez nous écrire par WhatsApp depuis le lien « Nous écrire » présent sur le site.",
    "Le site et sa base de données sont hébergés par Railway Corporation, sur des serveurs situés dans l'Union européenne (Pays-Bas).",
    "Votre agent, son code et ses contenus restent les vôtres.",
  ],
  privacy: [
    `${CONTROLLER.fr} Pour toute question ou demande : le lien « Nous écrire » du site.`,
    "Les mots de passe ne sont pas stockés en clair : ils sont hachés. Les secrets de vos agents sont chiffrés au repos.",
    "À ce jour : Railway (hébergement du site, du moteur d'appels et de la base de données, aux Pays-Bas) ;",
    PRIVACY_RETENTION.fr,
    "Il n'utilise ni cookie publicitaire ni outil de mesure d'audience tiers.",
    "Dernière mise à jour : 15 décembre 2026.",
  ],
  // § 3 / § 4's sentences carry the price source's figures: pinned below, on a mock catalogue.
  terms: [
    "Le service est fourni en l'état.",
    "Ces conditions sont soumises au droit français, et les litiges relèvent des tribunaux français compétents, sous réserve des règles impératives qui vous protègent.",
  ],
};
for (const p of VOX_LEGAL_PAGES) for (const sentence of PINNED[p]) assert.ok(frText(p).includes(sentence), `${p} FR verbatim: "${sentence.slice(0, 50)}…"`);
assert.ok(!/courrier|by post|a letter/.test(voxLegalStrings(VOX_LEGAL.legal.fr!).concat(voxLegalStrings(VOX_LEGAL.privacy.fr!), voxLegalStrings(VOX_LEGAL.legal.en!), voxLegalStrings(VOX_LEGAL.privacy.en!)).join(" ")), "no postal contact (07/12)");
assert.ok(voxLegalStrings(VOX_LEGAL.privacy.en!).join("\n").includes("Your agents' secrets are encrypted at rest."), "EN keeps the claim as is");
// The terms' figures come from the /tarifs price source (components/vox/pricing.ts), never typed:
// a mock catalogue with OTHER prices (59 € / 23 €) and a mock trial (9 days / 37 minutes) → the terms show those.
const ns = (s: string) => s.replace(/\s/g, " ");
const AMOUNT = /\d+(?:[.,]\d+)?\s?€|€\s?\d+(?:[.,]\d+)?/g;
const amountsOf = (s: string) => (ns(s).match(AMOUNT) ?? []).sort();
const termsText = (l: VoxLocale, pricing: VoxPricing | null, texts: VoxLegalTemplates = VOX_LEGAL_TEXTS) =>
  visible(render(l, "terms", voxLegalContent(MOCK, texts, pricing)));
// The mock catalogue row, through the same voxPricing /tarifs uses (vox-pages runs the terms ROUTE on it, and on a failed read).
const MOCK_ROW: VoxPricingRow = (() => {
  const catalogue = defaultProductCatalogue();
  catalogue.connect.EUR = { ...catalogue.connect.EUR, monthly: 59 };
  return { catalogue, connectorExtraMonthly: { EUR: 23, ILS: 91 } };
})();
const MOCK_TRIAL = { days: 9, minutes: 37 };
{
  const loaded = voxPricing(MOCK_ROW)!;
  const pricing: VoxPricing = { ...loaded, trial: { ...loaded.trial, ...MOCK_TRIAL } };
  assert.deepEqual([pricing.base, pricing.extra], [59, 23], "the mock catalogue reaches the price source");
  const EXPECTED: Record<VoxLocale, string[]> = {
    fr: [
      "Un essai de 9 jours ou de 37 minutes d'appel, au premier des deux atteint, avec un agent et son numéro, sans carte bancaire. Un seul essai par adresse e-mail.",
      "59 € par mois pour le premier agent et son numéro ; 23 € par mois pour chaque agent supplémentaire, numéro compris. Les minutes incluses sont partagées entre vos agents. Le paiement en ligne n'est pas encore ouvert : aucune somme n'est prélevée tant qu'il ne l'est pas, et vous en serez informé avant tout prélèvement.",
    ],
    en: [
      "A trial of 9 days or 37 call minutes, whichever is reached first, with one agent and its number, with no bank card.",
      "€59 per month for the first agent and its number; €23 per month for each additional agent, number included. The included minutes are shared between your agents.",
    ],
  };
  for (const l of VOX_LOCALES) {
    const text = ns(termsText(l, pricing));
    for (const sentence of EXPECTED[l]) assert.ok(text.includes(sentence), `terms ${l}: "${sentence.slice(0, 60)}…" (the source's figures)`);
    // Formatted exactly like /tarifs (formatVoxMoney), and no other amount.
    assert.deepEqual(amountsOf(text), [formatVoxMoney(59, l), formatVoxMoney(23, l)].map(ns).sort(), `terms ${l}: the source's two amounts, nothing else`);
    assert.ok(!/\b(?:14|100|49|19)\b/.test(text.replace(/\d{4}/g, "")), `terms ${l}: no default figure left`);
    assert.doesNotMatch(text, new RegExp(VOX_MESSAGES[l].Vox.pricing.unavailable), `terms ${l}: no « unavailable » next to the prices`);
  }
  // The price source failing (a failed read → null, as /tarifs) → § 4 says /tarifs' « unavailable » sentence, no amount.
  const failed = voxPricing(null);
  assert.equal(failed, null);
  for (const l of VOX_LOCALES) {
    const text = ns(termsText(l, failed));
    const rest = l === "fr" ? " Les minutes incluses sont partagées entre vos agents." : " The included minutes are shared between your agents.";
    assert.ok(text.includes(VOX_MESSAGES[l].Vox.pricing.unavailable + rest), `terms ${l}: § 4 = the « unavailable » sentence, then the text`);
    assert.deepEqual(amountsOf(text), [], `terms ${l}: no amount without the source`);
    // § 3: the trial is lib/trial.ts itself (no DB read behind it).
    assert.ok(text.includes(l === "fr" ? `Un essai de ${TRIAL_COPY_VALUES.days} jours ou de ${TRIAL_COPY_VALUES.minutes} minutes` : `A trial of ${TRIAL_COPY_VALUES.days} days or ${TRIAL_COPY_VALUES.minutes} call minutes`));
  }
  // The static texts (no source handed) are the « unavailable » ones too.
  for (const l of VOX_LOCALES) assert.deepEqual(amountsOf(voxLegalStrings(VOX_LEGAL.terms[l]!).join(" ")), [], `VOX_LEGAL.terms.${l}: no amount without the source`);
  // No price typed anywhere in the content file.
  const src = readFileSync(path.join(ROOT, "content/vox-legal.ts"), "utf8");
  assert.deepEqual(typedPriceOffenders([{ file: "content/vox-legal.ts", src }]), [], "content/vox-legal.ts types no price");
  // Mutant: a typed « 49 € » back in § 4 → caught by the page check and by the source check.
  const typed: VoxLegalTemplates = {
    ...VOX_LEGAL_TEXTS,
    terms: {
      ...VOX_LEGAL_TEXTS.terms,
      fr: (f, p) => ({ sections: [...VOX_LEGAL_TEXTS.terms.fr(f, p).sections, { heading: "4. Le prix", paragraphs: ["49 € par mois pour le premier agent et son numéro."] }] }),
    },
  };
  assert.notDeepEqual(amountsOf(ns(termsText("fr", pricing, typed))), [formatVoxMoney(59, "fr"), formatVoxMoney(23, "fr")].map(ns).sort(), "mutant caught: a typed 49 € next to the source's prices");
  assert.notDeepEqual(amountsOf(ns(termsText("fr", null, typed))), [], "mutant caught: a typed 49 € without the source");
  assert.equal(typedPriceOffenders([{ file: "content/vox-legal.ts", src: `${src}\nconst typed = "49 € par mois";\n` }]).length, 1, "mutant caught: 49 € typed in the content file");
}
// The templates name "aitamara" only in the site's address: the publisher's name comes from the config (vox-pages pins the exception).
for (const p of VOX_LEGAL_PAGES)
  for (const l of VOX_LOCALES) {
    const s = voxLegalStrings(voxLegalContent({ ...MOCK_FORMING, publisherName: "Éditeur Mock" })[p][l]!).join(" ");
    assert.equal((s.match(/aitamara/gi) ?? []).length, (s.match(/vox\.aitamara\.com/g) ?? []).length, `${p} ${l}: aitamara only in vox.aitamara.com`);
  }
console.log("  ✓ FR text = the drafts' wording (pinned sentences), EN keeps the claims, terms' figures = the /tarifs source (mock 59 € / 23 €, 9 days / 37 minutes; source down → unavailable)");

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
  //    The forgotten field must be one the text USES: `address` (registrationNumber is required but never rendered since 10/12).
  const forgetful = { ...VOX_LEGAL_FIELDS, legal: { ...VOX_LEGAL_FIELDS.legal, registered: VOX_LEGAL_FIELDS.legal.registered.filter((f) => f !== "address") } };
  assert.equal(voxLegalPageText(without(MOCK, "address"), "legal", "fr", VOX_LEGAL_TEXTS, forgetful), null, "mutant: forgotten field → placeholder");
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

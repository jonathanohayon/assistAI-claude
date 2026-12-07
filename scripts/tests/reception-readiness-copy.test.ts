// Reception landing readiness copy (07/12, VP): forward-looking marketing
// stands, but no invented figure, badge, benchmark or certification, and no
// false statement of present fact about data or money.
//   A1. The trust strip shows exactly four present facts (hosting in the
//       Netherlands, passwords never in clear, HTTPS, no ads / no resale);
//       no SOC 2, HDS, TLS 1.3, Paris + Francfort / "no US data" anywhere in
//       the reception messages or the marketing components (footer included).
//   A3. No setup-time figure: no seconds, no "5 minutes", no m:ss timestamp
//       on the Journey; one phrasing, "en quelques minutes".
//   C2. The logs page's load error reads "Erreur de chargement".
//   C3. The legacy add card reads "Les nouveaux agents se connectent sur Vox Tamara."
// Run with:  npx tsx scripts/tests/reception-readiness-copy.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Footer } from "../../components/marketing/Footer";
import { Journey } from "../../components/marketing/Journey";
import { TrustStrip } from "../../components/marketing/TrustStrip";

type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const LOCALES = ["fr", "en", "he"] as const;
type Locale = (typeof LOCALES)[number];
const messages = (l: Locale) => JSON.parse(read(`messages/${l}.json`));
const html = (l: Locale, node: ReactNode) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: l, messages: messages(l), timeZone: "UTC" } as ProviderProps, node));
const text = (h: string) => h.replace(/<[^>]*>/g, "\n").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");

/** Every string under a value, one per line. */
function strings(v: unknown): string {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (typeof x === "string") out.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") Object.values(x).forEach(walk);
  };
  walk(v);
  return out.join("\n");
}

// The namespaces the reception landing renders (components/marketing + its metadata).
const LANDING_NAMESPACES = [
  "Metadata", "Plans", "Nav", "Hero", "Integrations", "OutboundCalling", "Industries", "Features", "Performance",
  "TwoMinutes", "VoiceStudio", "Pricing", "PricingComparison", "SocialProof", "CTA", "FAQ", "Security", "Support", "Footer",
];
const landingCopy = (l: Locale) => {
  const m = messages(l);
  for (const ns of LANDING_NAMESPACES) assert.ok(m[ns], `${l}: namespace ${ns} exists`);
  return strings(LANDING_NAMESPACES.map((ns) => m[ns]));
};

// ── A1. Trust strip ─────────────────────────────────────────────────────────
const FOUR: Record<Locale, string[]> = {
  fr: ["Hébergé en Europe (Pays-Bas)", "Mots de passe jamais stockés en clair", "Échanges chiffrés (HTTPS)", "Aucune publicité, aucune revente de données"],
  en: ["Hosted in Europe (Netherlands)", "Passwords never stored in plain text", "Encrypted connections (HTTPS)", "No ads, no resale of data"],
  he: ["מאוחסן באירופה (הולנד)", "סיסמאות לעולם לא נשמרות כטקסט גלוי", "תקשורת מוצפנת (HTTPS)", "ללא פרסומות, ללא מכירת נתונים"],
};
// Removed claims, in the three locales.
const REMOVED_CLAIMS = [
  /SOC ?2/i, /\bHDS\b/, /Francfort/i, /\bFrankfurt\b/i, /פרנקפורט/, /Aucune donnée USA/i, /No US data/i, /לארה״ב/,
  /TLS ?1\.3/i, /Hébergeur santé/i, /health host/i, /מארח רפואי/, /Audit indépendant/i, /Independent audit/i, /ביקורת בלתי תלויה/,
  // VP 07/12: no compliance claim (« conforme RGPD »), and no false present fact about data access.
  /conforme RGPD/i, /GDPR[- ]compliant/i, /תואמ(?:ת)? GDPR/, /accessibles? uniquement à vous/i, /accessible only to you/i, /נגישים רק לך/,
  // VP 07/12: no setup-time figure anywhere in reception's copy (not only the landing).
  /en 2 minutes/i, /in 2 minutes/i, /תוך 2 דקות/,
  // VP 07/12: the strip's heading names no compliance (« Sécurité & données »).
  /Sécurité & conformité/i, /Security & compliance/i, /עמידה ברגולציה/,
  // VP 07/12: a status line is measured or absent (the footer's static « Tous les services en ligne »).
  /Tous les services en ligne/i, /All services online/i, /כל השירותים מקוונים/,
];
// The probe catches each removed line.
for (const s of ["SOC 2 en cours", "Compatible HDS", "Paris + Francfort", "Aucune donnée USA", "Chiffrement TLS 1.3", "SOC 2 בתהליך", "פריז + פרנקפורט", "Tamara est conforme RGPD", "Tamara is GDPR compliant", "Conforme RGPD · Hébergé", "accessibles uniquement à vous", "Opérationnel en 2 minutes", "Activate your agent in 2 minutes", "מוכן תוך 2 דקות"]) {
  assert.ok(REMOVED_CLAIMS.some((re) => re.test(s)), `probe catches "${s}"`);
}

for (const l of LOCALES) {
  const m = messages(l);
  // No removed claim in any of the locale's messages (not only the landing's).
  const all = strings(m);
  for (const re of REMOVED_CLAIMS) assert.ok(!re.test(all), `${l}: ${re} gone from messages/${l}.json`);
  // The strip's keys are exactly the four.
  assert.deepEqual(Object.keys(m.Security.badges), ["hosting", "passwords", "https", "noAds"], `${l}: four badge keys`);
  assert.deepEqual(Object.values(m.Security.badges).map((b) => (b as { title: string }).title), FOUR[l], `${l}: the four titles`);
  // Rendered: exactly four badges, in that order, nothing else.
  const strip = html(l, createElement(TrustStrip));
  const rendered = text(strip).split("\n").map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(rendered, [m.Security.kicker, ...FOUR[l]], `${l}: the strip renders the kicker + the four items`);
  assert.equal((strip.match(/rounded-full border border-white\/60/g) ?? []).length, 4, `${l}: four badge pills`);
  assert.equal((strip.match(/<svg /g) ?? []).length, 4, `${l}: one icon per item, no empty slot`);
  // Footer: no HDS badge, and no compliance badge row at all (VP 07/12: « RGPD » and « EU » removed; the strip says it in words).
  const footerHtml = html(l, createElement(Footer));
  const footer = text(footerHtml);
  for (const re of REMOVED_CLAIMS) assert.ok(!re.test(footer), `${l}: footer free of ${re}`);
  assert.doesNotMatch(footer, /\bRGPD\b|\bGDPR\b|(^|\n)\s*EU\s*(\n|$)/, `${l}: no « RGPD » / « EU » badge in the footer`);
  assert.equal(m.Security.kicker, { fr: "Sécurité & données", en: "Security & data", he: "אבטחה ונתונים" }[l], `${l}: the strip's heading`);
}

// No removed claim in the marketing components' source (the footer's badge row included).
function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* sources(p);
    else if (/\.(tsx?|mjs|js)$/.test(name)) yield p;
  }
}
let scanned = 0;
for (const file of sources(join(ROOT, "components/marketing"))) {
  scanned++;
  const src = readFileSync(file, "utf8");
  // Case-sensitive Frankfurt: the currency fallback calls api.frankfurter.app.
  for (const re of [/SOC ?2/, /\bHDS\b/, /Francfort/, /\bFrankfurt\b/, /Aucune donnée USA/, /TLS ?1\.3/]) {
    assert.ok(!re.test(src), `${file}: ${re}`);
  }
}
assert.ok(scanned > 20, `marketing sources scanned (${scanned})`);
// The new sentences (VP 07/12): the FAQ opens on facts, the sign-up / onboarding lines say « en quelques minutes ».
{
  const fr = messages("fr");
  assert.equal(fr.Signup.subtitle, "Opérationnel en quelques minutes. Sans engagement, sans carte bancaire.");
  const faq = strings(fr);
  assert.ok(faq.includes("Oui. Tamara héberge toutes les données en Europe (Pays-Bas), chiffre les échanges (HTTPS)"), "fr FAQ: opens on the facts");
  assert.ok(faq.includes("Les transcriptions sont conservées et accessibles depuis votre espace."), "fr FAQ: the true access sentence");
  assert.ok(faq.includes("Activez votre agent en quelques minutes."), "fr onboarding: « en quelques minutes »");
}
console.log("ok: A1 trust strip = four present facts; no SOC 2 / HDS / TLS 1.3 / Francfort / conforme RGPD / 2 minutes");

// ── A3. No setup-time figure ────────────────────────────────────────────────
const FEW: Record<Locale, string> = { fr: "en quelques minutes", en: "in a few minutes", he: "תוך כמה דקות" };
const SETUP_FIGURES = [
  /secondes?/i, /\bseconds?\b/i, /שניות/, /chrono/i,
  /\b5 minutes\b/i, /cinq minutes/i, /five minutes/i, /5 דקות/, /חמש דקות/,
  /\b2 minutes\b/i, /two minutes/i, /שתי דקות/, /\b120\b/,
  /\b\d{1,2}:\d{2}\b(?! ?(?:pm|am))/, // an m:ss timestamp (00:30 …)
];
for (const s of ["en moins de 120 secondes chrono", "en 5 minutes", "cinq minutes", "00:30", "02:00", "בשתי דקות"]) {
  assert.ok(SETUP_FIGURES.some((re) => re.test(s)), `probe catches "${s}"`);
}
for (const l of LOCALES) {
  const m = messages(l);
  // The mock call's transcript names a time of day (« 16:00 »): not a setup figure.
  const copy = landingCopy(l).replace(m.TwoMinutes.phone.transcriptText, "");
  for (const re of SETUP_FIGURES) assert.ok(!re.test(copy), `${l}: landing copy free of ${re}`);
  for (const [where, s] of [
    ["TwoMinutes.title", m.TwoMinutes.title],
    ["TwoMinutes.subtitle", m.TwoMinutes.subtitle],
    ["CTA.title", m.CTA.title],
    ["FAQ.q5.answer", m.FAQ.q5.answer],
  ] as const) {
    assert.ok(s.toLowerCase().includes(FEW[l]), `${l}: ${where} says "${FEW[l]}"`);
  }
  // The Journey rendered: its four steps, no timestamp.
  const journey = text(html(l, createElement(Journey))).replace(m.TwoMinutes.phone.transcriptText, "");
  for (const k of ["signup", "number", "agent", "live"]) assert.ok(journey.includes(m.TwoMinutes.steps[k].title), `${l}: step ${k} kept`);
  assert.ok(!/\b\d{1,2}:\d{2}\b/.test(journey), `${l}: no timestamp on the Journey`);
}
assert.equal(messages("fr").CTA.title, "Donnez une voix à votre cabinet en quelques minutes.");
const journeySrc = read("components/marketing/Journey.tsx");
assert.ok(!/\b\d{2}:\d{2}\b/.test(journeySrc), "Journey source: no m:ss timestamp");
assert.ok(!/\btime\s*:/.test(journeySrc), "Journey source: no step time field");
console.log("ok: A3 no setup-time figure; « en quelques minutes »");

// ── C2. Logs load error ─────────────────────────────────────────────────────
assert.equal(messages("fr").DashboardLogs.fetchError, "Erreur de chargement");
assert.equal(messages("en").DashboardLogs.fetchError, "Loading error");
assert.equal(messages("he").DashboardLogs.fetchError, "שגיאת טעינה");
for (const l of LOCALES) assert.ok(!/fetch error/i.test(strings(messages(l).DashboardLogs)), `${l}: no "fetch error" on the logs page`);
assert.match(read("app/[locale]/dashboard/logs/logs-view.tsx"), /t\("fetchError"\)/);
console.log("ok: C2 « Erreur de chargement »");

// ── C3. The legacy add card ─────────────────────────────────────────────────
assert.equal(messages("fr").ConnectorsList.add.soonLine, "Les nouveaux agents se connectent sur Vox Tamara.");
assert.equal(messages("en").ConnectorsList.add.soonLine, "New agents connect on Vox Tamara.");
assert.equal(messages("he").ConnectorsList.add.soonLine, "סוכנים חדשים מתחברים ב-Vox Tamara.");
for (const l of LOCALES) assert.ok(!/תמרה/.test(messages(l).ConnectorsList.add.soonLine), `${l}: Tamara in Latin letters`);
console.log("ok: C3 « Les nouveaux agents se connectent sur Vox Tamara. »");

console.log("reception-readiness-copy: ok");

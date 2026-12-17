// Reception's account-deletion box states what survives a deletion (VP 18/12, with tamaraVlad's
// PR 1 + PR 2): payment and number records are kept, without the owner's name or e-mail address.
// Verbatim per locale; the Hebrew is SINGULAR like the box's other two sentences (VP's choice a).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import he from "../../messages/he.json";

const SENTENCE = {
  fr: "Les enregistrements de vos paiements et de vos numéros (montants, dates, références de transaction) sont conservés, sans votre nom ni votre adresse e-mail.",
  en: "Your payment and number records (amounts, dates, transaction references) are kept, without your name or e-mail address.",
  he: "רישומי התשלומים והמספרים שלך (סכומים, תאריכים ואסמכתאות עסקה) נשמרים, ללא שמך וללא כתובת האימייל שלך.",
} as const;
// VP 18/12: the e-mail fingerprint (trial_history keeps an HMAC of the address, no id: tamaraVlad's list),
// after the payment / number sentence, before the closing « irreversible » one.
const FINGERPRINT = {
  fr: "Une empreinte codée de votre adresse e-mail est conservée, uniquement pour qu'elle ne puisse pas ouvrir un nouvel essai.",
  en: "A coded fingerprint of your e-mail address is kept, only so that it can't start a new trial.",
  he: "טביעת אצבע מקודדת של כתובת האימייל שלך נשמרת, רק כדי שלא ניתן יהיה לפתוח איתה תקופת ניסיון חדשה.",
} as const;
// VP 18/12: the box is TWO paragraphs: the warning (dangerDesc), ending on the irreversible sentence, then
// what survives (dangerKept: the payment / number records, then the e-mail fingerprint), smaller and muted.
const DESC = { fr: fr.DashboardSettings.dangerDesc, en: en.DashboardSettings.dangerDesc, he: he.DashboardSettings.dangerDesc };
const KEPT = { fr: fr.DashboardSettings.dangerKept, en: en.DashboardSettings.dangerKept, he: he.DashboardSettings.dangerKept };
const IRREVERSIBLE = { fr: "Action irréversible.", en: "Irreversible action.", he: "פעולה בלתי הפיכה." } as const;

for (const l of ["fr", "en", "he"] as const) {
  assert.equal(KEPT[l], `${SENTENCE[l]} ${FINGERPRINT[l]}`, `${l}: the kept paragraph = the records, then the fingerprint`);
  assert.ok(DESC[l].endsWith(IRREVERSIBLE[l]), `${l}: the warning ends on the irreversible sentence`);
  for (const s of [SENTENCE[l], FINGERPRINT[l]]) assert.ok(!DESC[l].includes(s), `${l}: the warning holds no retention sentence`);
  // Presence: the old single paragraph (retention before « irreversible ») would fail the ending check.
  assert.ok(!`${DESC[l].replace(IRREVERSIBLE[l], "")}${KEPT[l]} ${IRREVERSIBLE[l]}`.startsWith(DESC[l]), `${l}: presence (the merged paragraph differs)`);
  for (const banned of ["aucune donnée personnelle", "no personal", "ללא פרטים אישיים"]) assert.ok(![DESC[l], KEPT[l]].some((x) => x.includes(banned)), `${l}: no « ${banned} »`);
}
// The Hebrew register: the box is singular throughout (« שלך »), never the plural « שלכם ».
assert.ok(![DESC.he, KEPT.he].some((x) => x.includes("שלכם")), "he: one register in the box (singular)");
assert.ok(KEPT.he.replace("שלך", "שלכם").includes("שלכם"), "he: presence control for the register check");

// The render: the second paragraph is the page's small size (text-xs, never smaller) in slate-600, and
// slate-600 on the box's lightest-to-darkest backgrounds stays ≥ 4.5:1 (WCAG relative luminance).
{
  const src = readFileSync("app/[locale]/dashboard/settings/page.tsx", "utf8");
  assert.match(src, /<p className="mt-2 text-xs text-slate-600" data-danger-kept>\s*\{t\("dangerKept"\)\}/, "settings: the kept paragraph, text-xs, slate-600");
  assert.doesNotMatch(src, /data-danger-kept[^>]*text-\[(?:[0-9]|10|11)px\]/, "never below the page's small size");
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  const SLATE_600 = "#475569";
  // The box: red-50 at 50 % over the page; its lightest (white) and a darker pink than the page's gradient.
  for (const bg of ["#ffffff", "#fef2f2", "#f9e1e8", "#f5d0dc"]) assert.ok(ratio(SLATE_600, bg) >= 4.5, `slate-600 on ${bg}: ${ratio(SLATE_600, bg).toFixed(2)} ≥ 4.5`);
  // Presence: the page's muted token (slate-500) would NOT hold on the darker pink.
  assert.ok(ratio("#64748b", "#f5d0dc") < 4.5, "presence: slate-500 fails on the darker pink");
}
console.log("deletion-retention-copy: the warning ends on « irreversible »; the kept records + the e-mail fingerprint in their own small, muted paragraph (≥ 4.5:1); fr / en / he, he singular");

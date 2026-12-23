// The demo agent's rule after the model (lib/demo-agent/guard.ts): an answer with a number the text doesn't hold, a
// link, an e-mail address or a phone number is refused. Pure. Mock data only.
// Run with:  npx tsx scripts/tests/demo-agent-guard.test.ts
import assert from "node:assert/strict";

import { contactIn, guardRefusal, numbersOfText } from "../../lib/demo-agent/guard";

type L = "fr" | "en" | "he";
const verdict = (text: string, answer: string, l: L) => guardRefusal(answer, numbersOfText(text), l);
const ok = (text: string, answer: string, l: L = "fr") => assert.equal(verdict(text, answer, l), null, `may be said: « ${answer} » (text « ${text} »)`);
const no = (text: string, answer: string, l: L = "fr", why = "number") => assert.equal(verdict(text, answer, l), why, `refused: « ${answer} » (text « ${text} »)`);

// ── 1. One number, however it is written ────────────────────────────────────────────────────────────────────
const WAYS = ["1 200", "1\u202f200", "1\u00a0200", "1,200", "1.200", "1200", "1'200"];
for (const a of WAYS) for (const b of WAYS) ok(`Le modèle coûte ${a} euros.`, `Il coûte ${b} euros.`);
for (const a of ["4,50", "4.50", "4.5", "4,5"]) for (const b of ["4,50", "4.5"]) ok(`Café : ${a} €`, `Le café est à ${b} euros.`);
ok("Prix 1 200,50 euros", "Cela fait 1,200.50 euros.");
ok("Total 2 345 678", "2345678 en tout.");
ok("Ouvert de 09:00 à 18:30", "Nous ouvrons à 9 h et fermons à 18 h 30.");
ok("Prix : ١٢٠ شيكل", "120 shekels.");
ok("budget 10 000 euros", "About 10k euros.", "en");
console.log("ok: one number, however it is written");

// ── 2. A number the text doesn't hold ───────────────────────────────────────────────────────────────────────
for (const bad of ["Il coûte 1 300 euros.", "Il coûte 200 euros.", "Il coûte 1 euro.", "Il coûte 12 euros.", "Il coûte 1200,50 euros.", "Il coûte 120 euros.", "Garantie 2 ans, 1 200 euros."]) no("Le modèle coûte 1 200 euros.", bad);
no("Le café est à 4,50 euros.", "Il est à 45 euros.");
no("Le café est à 4,50 euros.", "Il est à 4 euros.");
no("Dix pour cent", "20 % de remise");
no("budget 10 euros", "About 10k euros.", "en");
no("Aucun chiffre ici.", "Nous avons 3 salles.");
ok("Aucun chiffre ici.", "Nous avons plusieurs salles.");
console.log("ok: a number absent from the text is refused, a part of a longer number too");

// ── 3. Numbers in words ─────────────────────────────────────────────────────────────────────────────────────
const FR: Array<[string, number]> = [
  ["deux", 2], ["dix-sept", 17], ["vingt et un", 21], ["trente-cinq", 35], ["soixante-dix", 70], ["soixante et onze", 71], ["soixante-dix-sept", 77], ["quatre-vingts", 80],
  ["quatre-vingt-cinq", 85], ["quatre-vingt-dix", 90], ["quatre-vingt-quinze", 95], ["quatre-vingt-dix-neuf", 99], ["cent", 100], ["cent un", 101], ["cent vingt", 120], ["deux cents", 200], ["trois cent cinquante", 350],
  ["cent quatre-vingt-dix", 190], ["mille", 1000], ["mille deux cents", 1200], ["deux mille vingt-six", 2026], ["douze mille trois cents", 12300], ["un million", 1000000], ["neuf euros", 9], ["neuf cents", 900],
];
const EN: Array<[string, number]> = [
  ["two", 2], ["twenty-five", 25], ["ninety nine", 99], ["one hundred", 100], ["one hundred and fifty", 150], ["three hundred twenty", 320], ["twelve hundred", 1200], ["one thousand two hundred", 1200],
  ["two thousand twenty-six", 2026], ["twelve thousand three hundred", 12300],
];
const HE: Array<[string, number]> = [
  ["שתיים", 2], ["שלוש עשרה", 13], ["עשרים", 20], ["עשרים ושלוש", 23], ["מאה", 100], ["מאה וחמישים", 150], ["מאתיים", 200], ["שלוש מאות", 300], ["אלף מאתיים", 1200], ["אלפיים", 2000], ["שלושת אלפים", 3000], ["בשבע", 7],
];
for (const [l, list] of [["fr", FR], ["en", EN], ["he", HE]] as const) {
  for (const [w, n] of list) {
    ok(`x ${n} y`, `x ${w} y`.replace("euros y", "euros"), l);
    ok(`x ${w} y`, `x ${n} y`, l);
    no(`x ${n + 1000003} y`, `x ${w} y`, l);
  }
}
// An article is not a number; « neuf » is also « new »; Monday is « second day ».
ok("Rien.", "C'est une machine, un vrai plaisir, et tout est neuf.");
ok("Nothing.", "One moment, that one is a good choice.", "en");
ok("כלום", "פתוח ביום שני.", "he");
no("Rien.", "Cela coûte neuf euros.");
no("Rien.", "Nous avons deux salles et trois jardins.");
console.log("ok: numbers in words (fr, en, he), articles left alone");

// ── 4. Links, e-mail addresses, phone numbers: refused even when the text holds them ────────────────────────
for (const [a, why] of [
  ["Voyez https://example.com/x", "url"], ["Voyez www.example.test", "url"], ["C'est sur example.com", "url"], ["C'est sur exemple point com", "url"], ["Go to example dot com", "url"],
  ["Écrivez à contact@example.com", "email"], ["Écrivez à contact arobase exemple", "email"],
  ["Appelez le 01 23 45 67 89", "phone"], ["Appelez le +33123456789", "phone"], ["Call (555) 010-0199", "phone"], ["Call 555-0199", "phone"], ["Appelez le 01.23.45.67.89", "phone"], ["Appelez le 0123456789", "phone"],
  ["Appelez le zéro un, vingt-trois, quarante-cinq, soixante-sept, quatre-vingt-neuf", "phone"],
] as const) no(a, a, a.startsWith("Go") || a.startsWith("Call") ? "en" : "fr", why);
for (const fine of ["Ouvert depuis 1998-2024.", "Le 24/12/2026 à 18 h.", "Un budget de 12 500 000 euros.", "Entre 90 et 96 degrés, 18 grammes, en 25 à 30 secondes.", "Un bon café.Vous aimez ?"]) assert.equal(contactIn(fine, "fr"), null, fine);
console.log("ok: links, e-mail addresses and phone numbers are refused, dates and big prices are not");

console.log("ALL DEMO AGENT GUARD TESTS PASSED");

// The demo agent's rule after the model (lib/demo-agent/guard.ts): an answer with a number the text doesn't hold, or a
// web address, an e-mail address or a phone number that isn't exactly in it, is refused. Pure. Mock data only.
// Run with:  npx tsx scripts/tests/demo-agent-guard.test.ts
import assert from "node:assert/strict";

import { contactIn, factsOfText, guardRefusal } from "../../lib/demo-agent/guard";

type L = "fr" | "en" | "he";
const verdict = (text: string, answer: string, l: L) => guardRefusal(answer, factsOfText(text), l);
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

// ── 4. A web address, an e-mail address, a phone number the text doesn't hold ───────────────────────────────
for (const [a, why] of [
  ["Voyez https://example.com/x", "url"], ["Voyez www.example.test", "url"], ["C'est sur example.com", "url"], ["C'est sur exemple point com", "url"], ["Go to example dot com", "url"],
  ["Écrivez à contact@example.com", "email"], ["Écrivez à contact arobase exemple", "email"],
  ["Appelez le 01 23 45 67 89", "phone"], ["Appelez le +33123456789", "phone"], ["Call (555) 010-0199", "phone"], ["Call 555-0199", "phone"], ["Appelez le 01.23.45.67.89", "phone"], ["Appelez le 0123456789", "phone"],
  ["Appelez le zéro un, vingt-trois, quarante-cinq, soixante-sept, quatre-vingt-neuf", "phone"],
] as const) no("Pas de contact : 1 23 45 67 89.", a, a.startsWith("Go") || a.startsWith("Call") ? "en" : "fr", why);
for (const fine of ["Ouvert depuis 1998-2024.", "Le 24/12/2026 à 18 h.", "Un budget de 12 500 000 euros.", "Entre 90 et 96 degrés, 18 grammes, en 25 à 30 secondes.", "Un bon café.Vous aimez ?"]) assert.equal(contactIn(fine, "fr"), null, fine);
console.log("ok: contacts absent from the text are refused, dates and big prices are not contacts");

// ── 5. The text's own phone number: the same digits, however they are spaced ─────────────────────────────────
const TEL = "Atelier. Téléphone : 01 23 45 67 89\n12 rue du Test, du lundi au vendredi, 24 euros. Fermé le 10.";
for (const a of ["01 23 45 67 89", "01.23.45.67.89", "01-23-45-67-89", "0123456789", "01\u00a023\u202f45 67 89", "01\u201123\u201145\u201167\u201189", "0 123 456 789"]) {
  ok(TEL, `Appelez le ${a}.`);
  ok(`Tél. ${a}.`, "Appelez le 01 23 45 67 89, du lundi au vendredi.");
}
for (const a of [
  "Au 01 23 45 67 89, 24 euros la séance.", "Appelez le 01 23 45 67 89 (12 rue du Test).", "Le 01 23 45 67 89. 12 rue du Test.", "Le 01 23 45 67 89, un numéro gratuit.", "Call 01 23 45 67 89.",
]) ok(TEL, a);
// Near misses: one digit changed, two swapped, one more, one less, cut in two, more digits heard next to it, words.
for (const a of [
  "01 23 45 67 88", "01 23 45 76 89", "01 23 45 67 890", "01 23 45 67 8", "01 23 45 67", "1 23 45 67 89", "01 23 45 67 89 10", "10 01 23 45 67 89", "01 23 45 67 89, 10", "01 23 45 67 89 dix", "01 23 45 67 89, zéro",
  "01 23 45 67 89 un", "10, 01 23 45 67 89", "01 23 45 67 89/10", "01 23 45 67 89 01 23 45 67 89", "01 23 45", "01 23 45 67 89 ou 01 23 45 67 88", "A01 23 45 67 89", "01 23 45 67 89A", "01/23/45/67/89",
  "+33 1 23 45 67 89", "+1 23 45 67 89", "+01 23 45 67 89",
]) no(TEL, `Appelez le ${a}.`, "fr", "phone");
no(TEL, "Appelez le 01 23 45, puis 67 89.", "fr", "phone");
no(TEL, "Appelez le 01, puis 23 45, puis 67 89.");
no(TEL, "Appelez le zéro un, vingt-trois, quarante-cinq, soixante-sept, quatre-vingt-neuf.", "fr", "phone");
no(TEL, "Call zero one, twenty-three, forty-five, sixty-seven, eighty-nine.", "en", "phone");
// A part of a longer number of the text is not a number of the text.
for (const t of ["Dossier 90123456789", "SIRET 012 345 678 90123", "Réf. AB0123456789", "Réf. 0123456789AB", "Code 01 23 45 67 89 10"]) no(t, "Appelez le 01 23 45 67 89.", "fr", "phone");
no("Tél. 01 23 45 67\n89", "Appelez le 01 23 45 67.", "fr", "phone");
// The digits of a contact are not prices.
no(TEL, "La séance est à 45 euros.");
no("Écrivez à atelier45@example.com, site https://studio67.example.com/89", "C'est 45 euros.");
no("Écrivez à atelier45@example.com, site https://studio67.example.com/89", "C'est 67 euros.");
ok("Tailles 10 12 14 16 18", "Il existe en 12 et en 16.");
// +33: said as in the text, or as the same number in France. A national number never gets a country it doesn't have.
for (const t of ["Tél. +33 1 23 45 67 89", "Tél. +33 (0)1 23 45 67 89", "Tél. 0033 1 23 45 67 89", "Tél. +33123456789"]) {
  for (const a of ["+33 1 23 45 67 89", "+33 (0)1 23 45 67 89", "01 23 45 67 89"]) ok(t, `Appelez le ${a}.`);
  for (const a of ["+32 1 23 45 67 89", "+33 1 23 45 67 88", "33 1 23 45 67 89", "+33 01 23 45 67 89", "+1 23 45 67 89", "+33 1 23 45 67"]) no(t, `Appelez le ${a}.`, "fr", "phone");
}
no("Tel. +972 50 123 4567", "Appelez le 050 123 4567.", "fr", "phone");
no("Tel. 050 123 4567", "Appelez le +33 50 123 4567.", "fr", "phone");
ok("Call (555) 010-0199", "Call 555-010-0199.", "en");
ok("Call 555-0199", "Call 555 0199.", "en");
no("Call (555) 010-0199", "Call 010-0199.", "en", "phone");
ok("Deux lignes : 01 23 45 67 89 / 01 23 45 67 88", "Le 01 23 45 67 89 ou le 01 23 45 67 88.");
console.log("ok: a phone number of the text may be said, any other one may not");

// ── 6. The text's own e-mail address and web address ─────────────────────────────────────────────────────────
const NET = "Écrivez à Contact.Pro_1@Example.com. Réservez sur https://www.studio.example.com/reserver?x=1, plan sur example.org.";
for (const a of ["Écrivez à contact.pro_1@example.com.", "CONTACT.PRO_1@EXAMPLE.COM", "Le site est www.studio.example.com.", "Le site est studio.example.com.", "Sur Example.org, ou studio.example.com !"]) ok(NET, a);
for (const a of [
  "contact.pro_2@example.com", "contactpro_1@example.com", "x-contact.pro_1@example.com", "pro_1@example.com", "contact.pro_1@example.co", "contact.pro_1@example.com.fr", "contact.pro_1@sub.example.com",
  "contact.pro_1 @example.com", "contact.pro_1@example.com-x", "contact.pro_1 arobase example.com", "contact.pro_1@example.com et autre@example.com",
]) no(NET, `Écrivez à ${a}.`, "fr", "email");
for (const a of [
  "https://www.studio.example.com", "studio.example.com/reserver", "www.studio.example.com/autre", "studio.example.com/", "example.com", "www.example.org", "studio.example.co", "studio.example.com.fr", "my-studio.example.com",
  "a.studio.example.com", "studio.example.com slash reserver", "studio.example.com-x", "studio.example.com_x", "studio.example.com2", "my_studio.example.com", "studio.example.com point fr", "example.org ou example.net",
]) no(NET, `Voyez ${a}.`, "fr", "url");
no("Écrivez à atelier@example.com", "Notre site est example.com.", "fr", "url");
assert.equal(contactIn("Écrivez à contact.pro_1@example.com", "fr"), "email", "no text given: any contact is refused");
console.log("ok: an e-mail address and a domain of the text may be said, any other one may not");

console.log("ALL DEMO AGENT GUARD TESTS PASSED");

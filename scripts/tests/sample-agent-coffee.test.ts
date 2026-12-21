// The vox example agent's coffee-machine advisor (Jonathan 21/12, VP's spec): lib/sample-agent-coffee.ts.
//   1. each of the 10 machines reachable: by its name (its sheet), by a budget equal to its price, by a need;
//   2. budgets: the amount forms (« 1 100 € », « 1100€ », « 1.100 », « mille euros », « 2 000 », ₪ / ש״ח) and the
//      numbers that are NOT a budget (cups, grams, people, seconds, degrees, bar); the boundaries (exactly at a
//      price, one euro under, below the cheapest, above the most expensive home machine);
//   3. a need + a budget combine; cheapest / best; a comparison of two; a purchase → the honest example line;
//   4. every barista topic in fr / en / he, and the « good espresso » recipe;
//   5. spoken: every answer 1–3 sentences ending with a question (the greeting and a purchase's example line
//      excepted), no « ~ », no « € », no thousands separator; fr / en / he complete;
//   6. NO REAL BRAND: a list of real coffee brands / models scanned over the catalogue and every answer of the
//      corpus; presence control: a planted brand IS caught.
// Pure: no database, no network.  Run with:  npx tsx scripts/tests/sample-agent-coffee.test.ts
import assert from "node:assert/strict";

import {
  BARISTA,
  coffeeAnswer,
  frenchSpacing,
  GREETING,
  MACHINES,
  parseBudget,
  parseIntent,
  spokenPrice,
  type BaristaTopic,
  type CoffeeLanguage,
  type Machine,
} from "../../lib/sample-agent-coffee";

const LANGS: CoffeeLanguage[] = ["fr", "en", "he"];
const byId = (id: string): Machine => MACHINES.find((m) => m.id === id)!;
const said: string[] = []; // every answer produced below: the spoken + brand checks run over all of them
const ask = (q: string, l: CoffeeLanguage) => {
  const a = coffeeAnswer(q, l);
  said.push(a);
  return a;
};
const names = (a: string, m: Machine, l: CoffeeLanguage) => a.toLowerCase().includes(m.name[l].toLowerCase());

// ── 1. Each machine reachable ────────────────────────────────────────────────────────────────────────────
assert.equal(MACHINES.length, 10, "ten machines");
assert.deepEqual(MACHINES.map((m) => m.price), [...MACHINES.map((m) => m.price)].sort((a, b) => a - b), "ascending price");
for (const m of MACHINES) {
  for (const l of LANGS) {
    const a = ask(m.name[l], l);
    assert.ok(names(a, m, l) && a.includes(spokenPrice(m.price, l)), `${m.id} ${l}: named → its sheet (name + price): ${a}`);
    assert.ok(a.toLowerCase().includes(m.facts[0][l].toLowerCase()), `${m.id} ${l}: the sheet carries a fact`);
  }
}
// By a budget equal to its price (home machines; the café machine by the « pro » need).
for (const m of MACHINES.filter((x) => !x.needs.includes("pro"))) {
  const a = ask(`J'ai ${m.price} euros`, "fr");
  assert.ok(a.includes(m.name.fr) && /tombe pile/.test(a), `${m.id}: a budget of exactly its price → it: ${a}`);
}
assert.ok(names(ask("On ouvre un café, il nous faut une machine pro", "fr"), byId("pro-deux-groupes"), "fr"), "the café machine by the pro need");
assert.ok(names(ask("We run a coffee shop", "en"), byId("pro-deux-groupes"), "en"), "en: the pro need");
// By a need (presence: different needs → different first picks).
for (const [q, id] of [
  ["Je veux faire des cappuccinos.", "espresso-vapeur"],
  ["Je cherche une machine à capsules", "capsule"],
  ["Pour le bureau", "filtre"],
  ["J'ai une petite cuisine", "moka"],
  ["Je veux du café en grains, simple", "auto-grain"],
] as const) assert.ok(ask(q, "fr").includes(byId(id).name.fr), `need « ${q} » → ${id}`);
console.log("ok: 1. each of the 10 machines reachable (by name in fr / en / he, by its exact price, by a need)");

// ── 2. Budgets ───────────────────────────────────────────────────────────────────────────────────────────
for (const [q, want] of [
  ["J'ai 400 euros", 400],
  ["1 100 €", 1100],
  ["1100€", 1100],
  ["1.100 euros", 1100],
  ["mon budget : 1,100", 1100],
  ["mille euros", 1000],
  ["deux mille euros", 2000],
  ["autour de 2 000", 2000],
  ["€350", 350],
  ["I have 2,000 euros", 2000],
  ["about one thousand", 1000],
  ["יש לי 400 ש״ח", 400],
  ["יש לי 400 ש\"ח", 400],
  ["₪900", 900],
  ["אלף אירו", 1000],
  ["10 euros", 10],
] as const) assert.equal(parseBudget(q), want, `« ${q} » → ${want}`);
for (const q of [
  "2 tasses par jour",
  "18 grammes de café",
  "6 personnes au bureau",
  "25 à 30 secondes",
  "entre 90 et 96 degrés",
  "15 bars de pression",
  "3 cups a day",
  "36 grams out",
  "4 people in the office",
  "2 כוסות ביום",
  "18 גרם",
  "Je veux faire des cappuccinos.",
]) assert.equal(parseBudget(q), null, `« ${q} » is NOT a budget`);
// Boundaries.
{
  const duo = byId("expresso-moulin");
  const lait = byId("auto-lait");
  const under = ask(`${duo.price - 1} euros`, "fr");
  assert.ok(under.includes(lait.name.fr) && under.includes(duo.name.fr), `one euro under the Expresso Moulin → the Automatique Lait + the step up: ${under}`);
  assert.ok(under.indexOf(lait.name.fr) < under.indexOf(duo.name.fr), "the pick first, then the step up");
  const low = ask("J'ai 20 euros", "fr");
  assert.ok(/rien qui convienne/.test(low) && low.includes(byId("moka").name.fr), `below the cheapest → says so + the cheapest: ${low}`);
  const high = ask("J'ai 10 000 euros", "fr");
  assert.ok(high.includes(byId("double-chaudiere").name.fr) && !/monter un peu/.test(high), `above every home machine → the best home one, no step up: ${high}`);
  assert.ok(!high.includes(byId("pro-deux-groupes").name.fr), "a home buyer never gets the café machine");
}
console.log("ok: 2. budgets — every amount form; cups / grams / people / seconds / degrees / bar never read as one; the boundaries");

// ── 3. Combinations, extremes, comparison, purchase ──────────────────────────────────────────────────────
{
  const a = ask("J'ai 500 euros et je veux faire des cappuccinos", "fr");
  assert.ok(a.includes(byId("espresso-vapeur").name.fr) && a.includes(byId("auto-lait").name.fr), `budget + milk → the milk machines around it: ${a}`);
  assert.ok(!a.includes(byId("auto-grain").name.fr), "the need filters: the bean machine without milk drinks is not offered");
  assert.ok(ask("la moins chère", "fr").includes(byId("moka").name.fr), "cheapest → the Moka");
  assert.ok(ask("la moins chère pour des cappuccinos", "fr").includes(byId("espresso-vapeur").name.fr), "cheapest + milk → the cheapest milk machine");
  assert.ok(ask("the best one", "en").includes(byId("double-chaudiere").name.en), "best → the best home machine");
  const cmp = ask("Quelle différence entre l'Automatique Lait et la Double Chaudière ?", "fr");
  assert.ok(cmp.includes(byId("auto-lait").name.fr.replace(/^l'/, "")) && cmp.includes(byId("double-chaudiere").name.fr.replace(/^la /, "")), `a comparison names both: ${cmp}`);
  assert.equal(parseIntent("compare the Moka and the Dual Boiler").kind, "compare");
  for (const [q, l] of [["Je veux acheter la Moka", "fr"], ["Can I order the Moka?", "en"], ["אפשר להזמין את המוקה?", "he"]] as const) {
    assert.ok(/agent d'exemple\s:\srien n'est vendu ni enregistré|sample agent: nothing is sold or recorded|סוכנת לדוגמה: שום דבר לא נמכר ולא נרשם/.test(ask(q, l)), `${l}: a purchase → the honest example line`);
  }
  assert.doesNotMatch(ask("J'ai 400 euros", "fr"), /rien n'est vendu/, "presence: no example line without a purchase");
  const he = ask("יש לי 400 ש״ח", "he");
  assert.ok(/המחירים אצלנו באירו/.test(he) && /400/.test(he) && he.includes("אירו"), `he + shekels: says prices are in euros, the number untouched: ${he}`);
  assert.doesNotMatch(ask("יש לי 400 אירו", "he"), /המחירים אצלנו באירו/, "presence: euros asked → no shekel note");
}
console.log("ok: 3. budget + need combine; cheapest / best; a comparison; a purchase → the example line; he shekels → euros, not converted");

// ── 4. Barista knowledge ─────────────────────────────────────────────────────────────────────────────────
const TOPIC_QUESTIONS: Record<BaristaTopic, Record<CoffeeLanguage, string>> = {
  grind: { fr: "Quelle mouture pour un espresso ?", en: "What grind size should I use?", he: "איזו טחינה צריך?" },
  dose: { fr: "Quel ratio de café utiliser ?", en: "How many grams of coffee per shot?", he: "כמה קפה לשים?" },
  time: { fr: "Combien de temps doit couler un espresso ?", en: "How long should a shot take?", he: "כמה זמן לוקח אספרסו?" },
  temperature: { fr: "Quelle température pour l'eau ?", en: "What water temperature is best?", he: "איזו טמפרטורה צריכים המים?" },
  milk: { fr: "Comment faire mousser le lait ?", en: "How do I froth milk?", he: "איך להקציף חלב?" },
  beans: { fr: "Comment conserver mon café ?", en: "How should I store my beans?", he: "איך לשמור את הקפה טרי?" },
  descaling: { fr: "Quand détartrer la machine ?", en: "How often should I descale?", he: "מתי להסיר אבנית?" },
  cleaning: { fr: "Comment nettoyer la machine ?", en: "How do I clean the machine?", he: "איך לנקות את המכונה?" },
  crema: { fr: "Pourquoi je n'ai pas de crema ?", en: "Why is there no crema?", he: "למה אין קרמה?" },
  styles: { fr: "C'est quoi un ristretto ou un lungo ?", en: "What's a ristretto versus a lungo?", he: "מה זה ריסטרטו ולונגו?" },
  varieties: { fr: "Arabica ou robusta ?", en: "Arabica or robusta?", he: "ערביקה או רובוסטה?" },
  grinder: { fr: "Est-ce que le moulin est important ?", en: "Does the grinder matter?", he: "המטחנה חשובה?" },
};
assert.deepEqual(Object.keys(TOPIC_QUESTIONS).sort(), Object.keys(BARISTA).sort(), "every topic has its questions (12)");
assert.equal(Object.keys(BARISTA).length, 12);
for (const [topic, qs] of Object.entries(TOPIC_QUESTIONS) as Array<[BaristaTopic, Record<CoffeeLanguage, string>]>) {
  for (const l of LANGS) assert.equal(ask(qs[l], l), l === "fr" ? frenchSpacing(BARISTA[topic].answer[l]) : BARISTA[topic].answer[l], `${topic} ${l}: « ${qs[l]} »`);
}
// The standard figures, where they are stated (VP: only standard barista figures).
assert.match(BARISTA.dose.answer.fr, /18 grammes.*36 grammes/);
assert.match(BARISTA.time.answer.fr, /25 à 30 secondes/);
assert.match(BARISTA.milk.answer.fr, /60 à 65 degrés/);
assert.match(BARISTA.temperature.answer.fr, /90 et 96 degrés/);
for (const [q, l] of [["Comment réussir un bon espresso ?", "fr"], ["How do I make a good espresso?", "en"], ["איך מכינים אספרסו טוב?", "he"]] as const) {
  assert.equal(parseIntent(q).kind, "recipe", `${l}: the chip's question → the recipe`);
  assert.match(ask(q, l), /18.*36.*25.*30/, `${l}: the recipe's figures`);
}
console.log("ok: 4. every barista topic (12) in fr / en / he; the standard figures; the « good espresso » recipe");

// ── 5. Spoken + complete ─────────────────────────────────────────────────────────────────────────────────
for (const l of LANGS) {
  said.push(ask("Je cherche une voiture", l), ask("What time is it?", l));
  assert.equal(coffeeAnswer("", l), GREETING[l], `${l}: empty → the greeting`);
}
assert.equal(GREETING.fr, "Bonjour, je suis spécialiste de machines à café. Je peux vous aider à trouver le meilleur modèle pour vos besoins et votre budget.");
const EXAMPLE = /agent d'exemple\s:\srien n'est vendu|sample agent: nothing is sold|סוכנת לדוגמה/;
const sentences = (a: string) => a.split(/(?<=[.?!])\s+/).filter((x) => x.trim()).length;
for (const a of said.filter((x, i) => said.indexOf(x) === i && /[àéèçù]/.test(x))) {
  assert.doesNotMatch(a, / [?!:;]/, `fr: a narrow no-break space before « ? ! : ; », never a plain one: ${a}`);
}
assert.equal(frenchSpacing("Bonjour ? Oui : non"), "Bonjour\u202f? Oui\u202f: non", "presence: the rule rewrites");
for (const a of new Set(said)) {
  assert.doesNotMatch(a, /[~€₪$]/, `spoken: no symbol the voice spells out: ${a}`);
  assert.doesNotMatch(a, /\d[ .,  ]\d{3}\b/, `spoken: no thousands separator: ${a}`);
  assert.ok(a.trim().endsWith("?"), `ends with a next-step question: ${a}`);
  assert.ok(sentences(a) <= (EXAMPLE.test(a) ? 4 : 3), `1–3 sentences (+ the example line on a purchase): ${a}`);
}
const fields = (m: Machine) => [m.name, m.kind, m.suits, ...m.facts];
for (const m of MACHINES) for (const f of fields(m)) for (const l of LANGS) assert.ok(f[l]?.trim(), `${m.id}: complete in ${l}`);
for (const t of Object.values(BARISTA)) for (const l of LANGS) assert.ok(t.answer[l].trim(), `barista complete in ${l}`);
console.log(`ok: 5. spoken — ${new Set(said).size} distinct answers, each 1–3 sentences ending with a question, no « ~ » / « € » / separator; fr / en / he complete`);

// ── 6. No real brand / model ─────────────────────────────────────────────────────────────────────────────
// Real coffee-machine brands and model names (case-sensitive where the word is also a common one).
const REAL = /\b(Nespresso|De'?Longhi|Delonghi|Krups|Philips|Saeco|Jura|Breville|Gaggia|Rancilio|La Marzocco|Lelit|Bialetti|Melitta|Siemens|Smeg|Moulinex|Senseo|Dolce Gusto|Tassimo|Illy|Lavazza|Starbucks|Keurig|Bosch|Magimix|KitchenAid|Rocket Espresso|ECM|Profitec|Victoria Arduino|Nuova Simonelli|Faema|Eureka|Baratza|Mazzer|Hario|Chemex|Aeropress|Moka Express|Barista Pro|Barista Express|Barista Touch|Oracle|Dinamica|Magnifica|Lattissima|Vertuo|Sage)\b|נספרסו|דלונגי|ביאלטי/;
const found = (text: string) => REAL.exec(text)?.[0] ?? null;
const corpus = [
  ...MACHINES.flatMap((m) => fields(m).flatMap((f) => LANGS.map((l) => f[l]))),
  ...Object.values(BARISTA).flatMap((t) => LANGS.map((l) => t.answer[l])),
  ...LANGS.map((l) => GREETING[l]),
  ...said,
];
for (const text of corpus) assert.equal(found(text), null, `no real brand / model: « ${found(text)} » in ${text}`);
// Presence control: the guard DOES catch a planted brand (and a planted model, the reason two names were changed).
assert.equal(found(`${byId("moka").suits.fr}, comme une Bialetti`), "Bialetti", "presence: a planted brand is caught");
assert.equal(found("la Barista Pro à 2200 euros"), "Barista Pro", "presence: a real model name is caught");
assert.equal(found("une sage décision"), null, "a common word is not a brand (case-sensitive)");
console.log(`ok: 6. no real brand / model over ${corpus.length} strings; presence: a planted one IS caught`);

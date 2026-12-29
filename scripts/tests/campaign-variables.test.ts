// The {{variables}} of a campaign's texts (lib/campaigns/prompt.ts): for an
// ordinary contact file the text is the one served before, byte for byte
// (`previous` below is that code, kept as the reference); names of columns are
// plain text, and a value is put in once, as it is.
import assert from "node:assert/strict";
import { buildCampaignGreeting, buildCampaignInstructions, substituteVars } from "../../lib/campaigns/prompt";

type Contact = Parameters<typeof substituteVars>[1];

function previous(text: string, contact: Contact): string {
  let out = text
    .replace(/\{\{\s*name\s*\}\}/gi, contact.contactName || "")
    .replace(/\{\{\s*phone\s*\}\}/gi, contact.phoneNumber || "");
  for (const [k, v] of Object.entries(contact.vars ?? {})) {
    out = out.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, "gi"), String(v ?? ""));
  }
  return out;
}

// A small fixed-seed generator: the same examples on every run.
let seed = 20261229;
const rnd = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return Math.floor((seed / 0x80000000) * n);
};
const pick = <T,>(list: readonly T[]): T => list[rnd(list.length)];

const NAMES = ["ville", "Ville", "VILLE", "prénom", "PRÉNOM", "société", "date de visite", "code_postal", "n°", "עיר", "שם החברה", "company", "name", "Phone", "montant-ttc", "été 2026", "colonne1"];
const VALUES = ["Lyon", "Saint-Étienne", "", "Élodie & fils", "תל אביב", "12,50 €", "l'été", "a\nb", "  deux  ", "50 %", "x@y.example", "{seul}", "\"cité\"", "日本"];
const WORDS = ["Bonjour", "je vous appelle de", "à", ",", "!", "{", "}", "{{", "}}", "שלום", "\n", "l'offre", "{x}", "$1", "$&"];
const SPACES = ["", " ", "  ", "\t", "\u00a0"];
const caseOf = (s: string) => pick([s, s, s.toUpperCase(), s.toLowerCase()]);

let filled = 0;
let left = 0;
for (let i = 0; i < 20_000; i++) {
  const vars: Record<string, string> = {};
  for (let n = rnd(6); n > 0; n--) vars[pick(NAMES)] = pick(VALUES);
  const contact: Contact = { contactName: pick(["Ana", "Élodie", "דנה", "", undefined]), phoneNumber: pick(["+33199000001", "", undefined]), vars: rnd(20) ? vars : undefined };
  let text = "";
  for (let n = 1 + rnd(9); n > 0; n--) {
    text += rnd(2) ? pick(WORDS) + " " : `{{${pick(SPACES)}${caseOf(pick(NAMES))}${pick(SPACES)}}}`;
  }
  const now = substituteVars(text, contact);
  assert.equal(now, previous(text, contact), JSON.stringify({ text, contact }));
  if (now !== text) filled++;
  if (/\{\{\s*[^{}\s]/.test(now)) left++;
}
assert.ok(filled > 5_000 && left > 1_000, `the examples fill variables (${filled}) and leave unknown ones (${left})`);

// The whole texts of a call go through the same function.
const persona = { agentName: "Léa", greeting: "Bonjour {{ Name }}, à {{ville}} ?", instructions: "Parle de {{ville}} et de {{inconnue}}.", knowledge: "" };
const contact = { contactName: "Ana", vars: { ville: "Lyon" } };
assert.equal(buildCampaignGreeting({ persona }, contact), "Bonjour Ana, à Lyon ?");
assert.ok(buildCampaignInstructions({ goalPreset: "custom", objective: "", persona }, contact).includes("Parle de Lyon et de {{inconnue}}."));

// A column's name is plain text, whatever its punctuation.
for (const name of ["prix (€)", "(", "[", "a|b", "C++", "taux.tva", "\\", "constructor", "__proto"]) {
  assert.equal(substituteVars(`[{{ ${name} }}] a b taux-tva`, { vars: { [name]: "42" } }), "[42] a b taux-tva", name);
}
// A value is put in as it is, once.
for (const value of ["$&", "$1", "$`", "$$", "{{ville}}", "{{name}}", "{{phone}}"]) {
  const c = { contactName: value, phoneNumber: value, vars: { ville: "Lyon", autre: value } };
  assert.equal(substituteVars("[{{name}}|{{phone}}|{{autre}}|{{ville}}]", c), `[${value}|${value}|${value}|Lyon]`, value);
}
// The same in the whole texts of a call, wherever the name is put.
for (const contactName of ["Ana", "Élodie & fils", "$&", "{{ville}}", "{{name}}", "{{phone}}"]) {
  const c = { contactName, phoneNumber: "+33199000001", vars: { ville: "Lyon" } };
  const text = buildCampaignInstructions({ goalPreset: "custom", objective: "Parler à {{name}} de {{ville}}", persona }, c);
  assert.ok(text.includes(`\n\nTu appelles ${contactName}.\n\n`), contactName);
  assert.ok(text.includes(`Parler à ${contactName} de Lyon`), contactName);
  assert.equal(buildCampaignGreeting({ persona }, c), `Bonjour ${contactName}, à Lyon ?`);
}
assert.ok(!buildCampaignInstructions({ goalPreset: "custom", objective: "", persona }, {}).includes("Tu appelles "), "no name, no such line");
// Stored values that aren't text.
assert.equal(substituteVars("[{{a}}|{{b}}|{{c}}]", { vars: { a: null, b: 0, c: false } as unknown as Record<string, string> }), "[|0|false]");
// The contact's own name and phone win over columns called the same.
assert.equal(substituteVars("{{NAME}}/{{phone}}", { contactName: "", phoneNumber: "+33199000001", vars: { name: "x", Phone: "y" } }), "/+33199000001");
// A column nobody filled is an unknown variable, not something built in.
assert.equal(substituteVars("{{constructor}} {{toString}}", { vars: {} }), "{{constructor}} {{toString}}");
// The length of a text costs next to nothing.
const t0 = performance.now();
substituteVars("{{".repeat(50_000) + "x".repeat(50_000), contact);
assert.ok(performance.now() - t0 < 1000, "a long text is filled at once");

console.log(`ok: campaign variables, ${filled} filled examples identical to before`);

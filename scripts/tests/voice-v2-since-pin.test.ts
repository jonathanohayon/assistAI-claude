// The DB suites' main-vs-branch payload comparators set the voice v2 changes
// aside ONLY on their documented path (scripts/tests/fixtures/voice-v2-since-pin.mjs),
// and the engine-override / language-guard suites read the language rule's
// list change through scripts/tests/fixtures/engine-override/rule-lists.mjs.
// Pure, mock data only: proves each setting-aside, and that anything else is
// still reported (presence controls).
// Run with:  npx tsx scripts/tests/voice-v2-since-pin.test.ts

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { languageRule } from "tamara-voice/engine";

import { inboundLanguageDirective, withOutboundLanguages } from "../../lib/persona/languages";
import { alignVoiceV2SincePin } from "./fixtures/voice-v2-since-pin.mjs";

const SEP = "\n\n──────────────────────────────────────────\n\n";
// The receptionist's block before v2, verbatim (a pinned main serves it).
const OLD_FR = `LANGUE PAR DÉFAUT DU TENANT : français (code: fr).
- Utilise cette langue UNIQUEMENT pour le tout premier message d'accueil.
- Dès que ton interlocuteur parle, détecte sa langue et réponds STRICTEMENT dans la sienne.
- S'il/elle bascule à une autre langue, suis-le/la immédiatement.`;
const inbound = (block: string, tail = "Mock capabilities.") => ["Mock persona.", block, tail].join(SEP);
const NEW_FR = inboundLanguageDirective("fr", [], { supported: ["fr", "en", "he"], lock: false });
const NEW_FR_LOCK = inboundLanguageDirective("fr", [], { supported: ["fr", "en"], lock: true });
const same = (m: unknown, b: unknown) => {
  const [x, y] = alignVoiceV2SincePin(m, b);
  return JSON.stringify(x) === JSON.stringify(y);
};

// 1. The receptionist's block: old ↔ new (switch and lock variants), set aside; the rest compared.
assert.ok(same({ instructions: inbound(OLD_FR) }, { instructions: inbound(NEW_FR) }), "the block, set aside");
assert.ok(same({ instructions: inbound(OLD_FR) }, { instructions: inbound(NEW_FR_LOCK) }), "the lock variant too");
assert.ok(!same({ instructions: inbound(OLD_FR) }, { instructions: inbound(NEW_FR, "Other capabilities.") }), "presence: a change elsewhere is still reported");
assert.ok(!same({ instructions: inbound(OLD_FR) }, { instructions: inbound(NEW_FR).replace("Mock persona.", "Other persona.") }), "presence: before the block too");
assert.throws(() => alignVoiceV2SincePin({ instructions: inbound(OLD_FR) }, { instructions: inbound(OLD_FR) }), /not the documented one/, "the branch still on the old block: fails");
assert.throws(() => alignVoiceV2SincePin({ instructions: inbound(OLD_FR) }, { instructions: inbound(inboundLanguageDirective("he", [], { supported: ["he"], lock: false })) }), /header lines differ/, "another call language: fails");
console.log("ok: 1. the receptionist's language block: set aside old ↔ new (switch / lock); any other change reported");

// 2. An outbound prompt: main's old list line (or none) ↔ the branch's rule, set aside at its place.
const camp = "Mock campaign.";
const disclosure = "\n\nANNONCE IA : mock.";
const rule = languageRule({ call: "fr", supported: ["fr", "en", "he"], lock: false, lang: "fr" });
assert.ok(same({ instructions: camp + disclosure }, { instructions: `${withOutboundLanguages(camp, "fr", [])}${disclosure}` }), "no list on main, the rule on the branch");
assert.ok(same({ instructions: `${camp}\n\nLANGUES PARLÉES : français (fr), anglais (US) (en).${disclosure}` }, { instructions: `${camp}\n\n${rule}${disclosure}` }), "main's list line ↔ the rule");
assert.ok(!same({ instructions: camp }, { instructions: `Other.\n\n${rule}` }), "presence: the campaign text still compared");
assert.throws(() => alignVoiceV2SincePin({ instructions: camp }, { instructions: `${camp}\n\n${rule}\n\n${rule}` }), /outbound language blocks/, "two rule blocks: fails");
console.log("ok: 2. an outbound prompt's language block set aside at its place; the rest compared");

// 3. temperature + reactivite: numbers on main, both gone on the branch → set aside; nothing else.
assert.ok(same({ model: "m", temperature: 0.667, speed: 1, reactivite: 5 }, { model: "m", speed: 1 }), "the two dead fields set aside");
assert.ok(!same({ speed: 1, temperature: 0.667, reactivite: 5 }, { speed: 1.1 }), "presence: speed still compared");
assert.throws(() => alignVoiceV2SincePin({ temperature: 0.667, reactivite: 5 }, { reactivite: 5 }), /must leave together/, "only one gone: fails");
assert.throws(() => alignVoiceV2SincePin({ temperature: 0.667 }, {}), /must leave together/, "temperature alone (no reactivite on main): not the documented path, fails");
// Nested (a payload inside a response object) and arrays walked.
assert.ok(same({ a: [{ instructions: inbound(OLD_FR) }] }, { a: [{ instructions: inbound(NEW_FR) }] }), "walked into arrays");
console.log("ok: 3. temperature + reactivite set aside together only; nested values walked");

// 4. rule-lists.mjs: one line per case whose instructions differ only by the rule's list; anything else fails.
{
  const dir = mkdtempSync(path.join(tmpdir(), "rule-lists-"));
  try {
    const snap = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, instructions]) => [k, { status: 200, text: JSON.stringify({ instructions }) }]));
    const a = inbound(inboundLanguageDirective("fr", [], { supported: ["fr", "en"], lock: false }));
    const b = inbound(inboundLanguageDirective("fr", [], { supported: ["fr", "en", "he"], lock: false }));
    writeFileSync(path.join(dir, "a.json"), JSON.stringify(snap({ "config web a": a, "config web b": a })));
    writeFileSync(path.join(dir, "b.json"), JSON.stringify(snap({ "config web a": b, "config web b": a })));
    writeFileSync(path.join(dir, "c.json"), JSON.stringify(snap({ "config web a": b.replace("Mock persona.", "Other."), "config web b": a })));
    const run = (x: string, y: string) => execFileSync("node", ["scripts/tests/fixtures/engine-override/rule-lists.mjs", path.join(dir, x), path.join(dir, y)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    assert.equal(run("a.json", "b.json"), "config web a\tfrançais, anglais → français, anglais, hébreu");
    // A nested text (the prompt preview's admin.instructions) is read too, named by its path.
    const nested = (instructions: string) => ({ "preview inbound a": { status: 200, text: JSON.stringify({ admin: { instructions } }) } });
    writeFileSync(path.join(dir, "pa.json"), JSON.stringify(nested(a)));
    writeFileSync(path.join(dir, "pb.json"), JSON.stringify(nested(b)));
    assert.equal(run("pa.json", "pb.json"), "preview inbound a\tadmin.instructions: français, anglais → français, anglais, hébreu");
    assert.equal(run("a.json", "a.json"), "", "identical → nothing");
    assert.throws(() => run("a.json", "c.json"), "a change beyond the list fails");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("ok: 4. rule-lists: the list change per case; any other instructions change fails");
}

console.log("ALL VOICE-V2-SINCE-PIN TESTS PASSED");

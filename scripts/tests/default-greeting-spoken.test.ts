// The stored greeting is read to callers word for word, and our old defaults were instructions to the agent. They are
// now « Automatique », for the callers and in the settings, and no default is an instruction any more.
// Run with:  npx tsx scripts/tests/default-greeting-spoken.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { heardGreeting } from "../../components/bricks/persona/persona-ui";
import { effectiveGreeting } from "../../lib/ai-disclosure";
import { INITIAL_GREETING } from "../../lib/db/seed-texts";
import { neutralSeed, seedForNewAccount } from "../../lib/neutral-seed";
import { greetingFingerprint, isOldDefaultGreeting, looksLikeInstruction, OLD_DEFAULT_GREETINGS } from "../../lib/old-default-greetings";
import { personaFromInbound } from "../../lib/persona/adapters";
import { currentInboundPersona, inboundPersonaUpdates, shownInboundPersona, withoutKeptSentence } from "../../lib/persona/store";

const read = (f: string) => readFileSync(f, "utf8");
const cfg = (greetingInstructions: string | null, primaryLanguage = "fr", over: { aiDisclosureEnabled?: boolean; agentName?: string } = {}) => ({
  agentName: "Mocka", aiDisclosureEnabled: true, aiDisclosureText: "", ...over, greetingInstructions, primaryLanguage,
});
const HEARD = {
  fr: "Bonjour, vous êtes chez Demo Salon, je suis Mocka, une intelligence artificielle. Comment puis-je vous aider ?",
  en: "Hello, you've reached Demo Salon, I'm Mocka, an AI assistant. How can I help you?",
  he: effectiveGreeting(cfg("", "he"), "Demo Salon"),
};

// 1. Every old default, in every language: the caller hears the default sentence, exactly as with an empty greeting.
assert.equal(OLD_DEFAULT_GREETINGS.length, 10);
assert.equal(new Set(OLD_DEFAULT_GREETINGS).size, 10);
for (const [i, old] of OLD_DEFAULT_GREETINGS.entries()) {
  assert.ok(looksLikeInstruction(old), `text ${i} is an instruction (the warning sees it)`);
  for (const l of ["fr", "en", "he"] as const) {
    for (const t of [old, `  ${old}\n`]) assert.equal(effectiveGreeting(cfg(t, l), "Demo Salon"), HEARD[l], `text ${i}, ${l}`);
    assert.ok(!looksLikeInstruction(HEARD[l]));
  }
  // Disclosure off: nothing to read (the agent opens the call itself), never the instruction.
  assert.equal(effectiveGreeting(cfg(old, "fr", { aiDisclosureEnabled: false }), "Demo Salon"), "");
  // One character more or less: the customer's own text, untouched.
  for (const near of [`${old}!`, old.slice(0, -1), old.slice(1)]) assert.equal(isOldDefaultGreeting(near), false, `text ${i}, changed`);
}
// Only the name changed: still our instruction; the caller hears the ACCOUNT's name, as the settings show. Anything else: the owner's text.
for (const l of ["fr", "en", "he"] as const) {
  const [before, after] = OLD_DEFAULT_GREETINGS[{ fr: 0, he: 1, en: 2 }[l]].split("Tamara");
  for (const name of ["Léa", "Marie-Claude", "נועה", "Anne Sophie D'Arc", "a".repeat(40)]) {
    assert.equal(effectiveGreeting(cfg(before + name + after, l), "Demo Salon"), HEARD[l], `${l}: ${name}`);
    assert.deepEqual(shownInboundPersona(null, cfg(before + name + after, l)).greeting, { mode: "auto", text: "" });
  }
  for (const other of ["", " ", "Léa. Sois drôle", "Léa, la patronne", "Léa et donne les horaires du jour", "un deux trois quatre", "Léa\nSophie", "Léa 2", "Léa  Sophie", "a".repeat(41)]) {
    assert.equal(isOldDefaultGreeting(before + other + after), false, `${l}: « ${other} » is the owner's text`);
  }
  assert.equal(isOldDefaultGreeting(`${before}Léa${after} Sois drôle.`), false, `${l}: a sentence added`);
}
const own = "Bonjour, Demo Salon, à votre écoute.";
assert.equal(effectiveGreeting(cfg(own, "fr", { aiDisclosureEnabled: false }), "Demo Salon"), own);
for (const none of ["", "  ", null, undefined]) assert.equal(isOldDefaultGreeting(none), false);
// The payload, the recorded opening, its warm-up and the preview all read the greeting through that one function.
for (const f of ["lib/agent/session-config/inbound.ts", "app/api/agent/greeting-audio/route.ts", "lib/greeting-warm.ts", "lib/agent/session-instructions-load.ts"]) assert.match(read(f), /effectiveGreeting\(/, f);
console.log("ok: 1. callers hear the default sentence, never an old instruction");

// 2. The default that names a customer: length and fingerprint only (its text is in no file, test or message).
const lib = read("lib/old-default-greetings.ts");
const fp = lib.match(/OLD_DEFAULT_FINGERPRINT = "(\d+:[0-9a-f]+)"/)?.[1];
assert.ok(fp, "a length and a hash");
assert.match(lib, /greetingFingerprint\(t\) === OLD_DEFAULT_FINGERPRINT/);
assert.equal(greetingFingerprint("Mock"), greetingFingerprint("Mock"));
assert.notEqual(greetingFingerprint("Mock"), greetingFingerprint("Mocl"));
assert.ok(!OLD_DEFAULT_GREETINGS.some((t) => greetingFingerprint(t) === fp), "not one of the clear ones");
assert.doesNotMatch(lib, /^import /m, "shared with the browser: no import");
console.log("ok: 2. the fingerprint");

// 3. The settings show « Automatique » with an empty box; saving anything else leaves the stored text.
for (const old of OLD_DEFAULT_GREETINGS) {
  const row = { ...cfg(old), personaConfig: null as unknown };
  const stored = { ...personaFromInbound(row), languages: ["en" as const] };
  for (const personaConfig of [null, stored]) {
    const shown = shownInboundPersona(personaConfig, row);
    assert.deepEqual(shown.greeting, { mode: "auto", text: "" });
    assert.equal(heardGreeting(shown, "inbound", { businessName: "Demo Salon" }), HEARD.fr, "« Les appelants entendront »");
    assert.deepEqual({ ...shown, greeting: null }, { ...currentInboundPersona(personaConfig, row), greeting: null }, "nothing else changes");
    const save = inboundPersonaUpdates({ personaConfig: { name: "Dana" } }, { ...row, personaConfig }, false);
    assert.ok(save && "updates" in save);
    assert.equal(save.updates.greetingInstructions, old, "the stored text is not rewritten");
    const typed = inboundPersonaUpdates({ personaConfig: { greeting: { mode: "custom", text: own } } }, { ...row, personaConfig }, false);
    assert.ok(typed && "updates" in typed);
    assert.equal(typed.updates.greetingInstructions, own);
  }
}
const ownRow = cfg(own);
assert.deepEqual(shownInboundPersona(null, ownRow), currentInboundPersona(null, ownRow), "a customer's sentence is shown as it is");
// Every screen and answer that serves the persona uses the shown one.
for (const f of ["lib/admin/tenant-config-view.ts", "app/[locale]/dashboard/config/config-page.tsx", "app/admin/users/[userId]/admin-config-page.tsx", "app/api/admin/configs/[userId]/route.ts", "app/api/dashboard/config/route.ts"]) {
  assert.match(read(f), /personaConfig: shownInboundPersona\(/, f);
  assert.doesNotMatch(read(f), /currentInboundPersona/, f);
}
console.log("ok: 3. the settings");

// 4. New accounts and resets: « Automatique », and no default anywhere speaks to the agent.
for (const l of ["fr", "he", "en"]) assert.equal(neutralSeed(l).greeting, "");
assert.equal(seedForNewAccount("whatsapp" as never, "fr", {}, { whatsapp: OLD_DEFAULT_GREETINGS[0] }).greeting, "", "an old default typed in the admin field");
assert.equal(seedForNewAccount("whatsapp" as never, "fr", {}, { whatsapp: ` ${own} ` }).greeting, own, "the admin's sentence still wins");
assert.ok(INITIAL_GREETING && !looksLikeInstruction(INITIAL_GREETING), "the developers' sample account");
const kept = { ...personaFromInbound(cfg("")), greeting: { mode: "auto" as const, text: own } };
assert.deepEqual(withoutKeptSentence(kept).greeting, { mode: "auto", text: "" }, "a reset hides no old sentence behind « Automatique »");
assert.match(read("lib/persona-reset.ts"), /withoutKeptSentence\(inboundPersonaAfterLegacy\(row, neutral\)\)/);
assert.match(read("app/api/admin/internal-apply-default-prompt/route.ts"), /inboundContractRefresh\(before, \{ greetingInstructions: defaults\.greeting \}, true\)/);
// No other source file still holds one of the texts (it could be stored again).
const holders = execFileSync("git", ["grep", "--untracked", "-lF", "-e", "Salue l'appelant brièvement, présente-toi", "-e", "Salue chaleureusement l'appelant", "-e", "Greet the caller briefly, introduce", "--", "lib", "app", "components", "scripts", ":!scripts/tests"], { encoding: "utf8" }).trim().split("\n");
assert.deepEqual(holders, ["lib/old-default-greetings.ts"]);
console.log("ok: 4. new accounts and resets");

// 5. The admin field: the warning, on instructions only; the example it shows is a sentence.
for (const t of ["Salue l'appelant et demande son nom.", "Présente-toi comme Léa.", "Bonjour. Présente-toi puis demande comment aider.", "Greet the caller.", "ברכי את המתקשר"]) assert.ok(looksLikeInstruction(t), t);
for (const t of ["", "Bonjour, comment puis-je vous aider ?", "Bienvenue chez Demo Salon, je vous écoute.", "Hello, how can I help you?", "Welcome to Demo Salon.", "שלום, איך אפשר לעזור?", INITIAL_GREETING]) assert.ok(!looksLikeInstruction(t), t);
const form = read("app/admin/global-instructions-form.tsx");
const example = form.match(/PLACEHOLDER_GREETING = `([^\n]+)/)?.[1];
assert.ok(example && !looksLikeInstruction(example));
assert.equal(form.match(/looksLikeInstruction\(greetingByPlan/g)?.length, 2);
console.log("ok: 5. the admin warning");
console.log("ALL DEFAULT-GREETING TESTS PASSED");

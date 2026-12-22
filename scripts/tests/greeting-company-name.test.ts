// The company's name said to callers comes from the company sheet only, never
// from users.display_name (a Google sign-up stores the PERSON's name there):
// same rule for the calls, the recording and the settings; no name = a
// greeting without one. Mock data only.
// Run with:  npx tsx scripts/tests/greeting-company-name.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";

import { PersonaBrick } from "../../components/bricks/persona/PersonaBrick";
import { automaticSaysBusinessName, heardGreeting } from "../../components/bricks/persona/persona-ui";
import { accountFrom } from "../../lib/agent/adapters";
import { effectiveGreeting } from "../../lib/ai-disclosure";
import { companyName } from "../../lib/business";
import { DEFAULT_PERSONA, type Persona } from "../../lib/persona/contract";

const PERSON = "Mock Person";
const named = { identity: { name: "  Demo\nSalon ", tagline: "", email: "" }, centres: [], services: [] };
assert.equal(companyName(named), "Demo Salon", "one line, trimmed");
for (const none of [null, undefined, {}, { identity: {} }, { identity: { name: "   " } }]) assert.equal(companyName(none), "");

// No name in the sheet: the sentence without one, in the three languages; calls = settings.
const WITHOUT: [Persona["primaryLanguage"], string][] = [
  ["fr", "Bonjour, je suis Tamara, une intelligence artificielle. Comment puis-je vous aider ?"],
  ["en", "Hello, I'm Tamara, an AI assistant. How can I help you?"],
  ["he", "שלום, כאן Tamara, בינה מלאכותית. איך אפשר לעזור?"],
];
const P = (over: Partial<Persona> = {}): Persona => ({ ...DEFAULT_PERSONA, name: "Tamara", ...over });
for (const [l, text] of WITHOUT) {
  const cfg = { greetingInstructions: "", agentName: "Tamara", primaryLanguage: l, aiDisclosureEnabled: true, aiDisclosureText: "" };
  assert.equal(effectiveGreeting(cfg, companyName(null)), text);
  assert.equal(heardGreeting(P({ primaryLanguage: l }), "inbound", { businessName: "" }), text, "the settings");
  assert.ok(effectiveGreeting(cfg, companyName(named)).includes("Demo Salon"));
}

// The account contract: the sheet's name, whatever display_name holds.
const user = { id: "00000000-0000-0000-0000-00000000000a", displayName: PERSON, subscriptionPlan: "premium", companySheet: null };
assert.equal(accountFrom(user, null).businessName, "");

// No reader may hand display_name to the greeting again.
const files = execFileSync("git", ["grep", "--untracked", "-l", "effectiveGreeting(", "--", "app", "lib", "components", ":(glob)scripts/*.ts"], { encoding: "utf8" }).trim().split("\n");
assert.ok(files.length >= 6, `scan read ${files.length} files`);
for (const f of files) {
  const src = readFileSync(f, "utf8");
  for (const m of src.matchAll(/effectiveGreeting\(/g)) assert.doesNotMatch(src.slice(m.index, m.index + 500).split(";")[0], /displayName/, f);
}
assert.doesNotMatch(readFileSync("lib/greeting-warm.ts", "utf8"), /displayName/);
assert.doesNotMatch(readFileSync("app/[locale]/onboarding/page.tsx", "utf8"), /\.displayName|displayName:/, "the welcome step is never prefilled with display_name");

// The settings line: only where the name would be said, is missing, and a field exists.
assert.equal(automaticSaysBusinessName(P()), true);
assert.equal(automaticSaysBusinessName(P({ greeting: { mode: "custom", text: "Bonjour !" } })), false, "« Ma phrase »");
assert.equal(automaticSaysBusinessName(P({ aiDisclosure: { enabled: true, text: "Je suis une IA." } })), false, "the owner's own announcement");
assert.equal(automaticSaysBusinessName(P({ aiDisclosure: { enabled: false, text: "" } })), false, "announcement off");

const LINE = { fr: "Ajoutez le nom de votre entreprise pour que les appelants l'entendent.", en: "Add your company name so callers hear it.", he: "הוסיפו את שם העסק שלכם כדי שהמתקשרים ישמעו אותו." };
const page = (l: keyof typeof LINE, props: Record<string, unknown>, value = P()) =>
  renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: l, messages: JSON.parse(readFileSync(`messages/${l}.json`, "utf8")), timeZone: "UTC" } as never,
      createElement(PersonaBrick, { value, onChange: () => {}, kind: "inbound", ...props } as never),
    ),
  ).replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
for (const l of Object.keys(LINE) as (keyof typeof LINE)[]) {
  const onAddBusinessName = () => {};
  assert.ok(page(l, { onAddBusinessName }).includes(LINE[l]), `${l}: shown`);
  assert.ok(!page(l, { onAddBusinessName, businessName: "Demo Salon" }).includes(LINE[l]), `${l}: a name → no line`);
  assert.ok(!page(l, {}).includes(LINE[l]), `${l}: no field → no line`);
  assert.ok(!page(l, { onAddBusinessName, kind: "outbound" }).includes(LINE[l]), `${l}: outbound → no line`);
  assert.ok(!page(l, { onAddBusinessName }, P({ greeting: { mode: "custom", text: "Bonjour !" } })).includes(LINE[l]), `${l}: « Ma phrase » → no line`);
}
console.log("ALL GREETING-COMPANY-NAME TESTS PASSED");

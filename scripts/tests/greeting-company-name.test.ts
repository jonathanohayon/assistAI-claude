// The company's name said to callers (lib/spoken-company-name.ts): the company
// sheet's, else the account's, except on an account created with Google
// (users.display_name holds the PERSON's name there): a greeting without one.
// The calls, the recording and the settings on a real DB: opener-engine-db,
// section 10. Mock data only.
// Run with:  npx tsx scripts/tests/greeting-company-name.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";

import { PersonaPanel } from "../../app/[locale]/dashboard/config/persona-panel";
import { PersonaBrick } from "../../components/bricks/persona/PersonaBrick";
import { automaticSaysBusinessName, heardGreeting } from "../../components/bricks/persona/persona-ui";
import { accountFrom } from "../../lib/agent/adapters";
import { effectiveGreeting } from "../../lib/ai-disclosure";
import { companyName } from "../../lib/business";
import { DEFAULT_PERSONA, type Persona } from "../../lib/persona/contract";
import { spokenCompanyNameReader } from "../../lib/spoken-company-name";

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

// The account contract: the name it is given, never display_name by itself.
const user = { id: "00000000-0000-0000-0000-00000000000a", displayName: PERSON, subscriptionPlan: "premium", companySheet: null };
assert.equal(accountFrom(user, null).businessName, "");

// No reader may hand display_name straight to the greeting: they all go through the rule.
const files = execFileSync("git", ["grep", "--untracked", "-l", "effectiveGreeting(", "--", "app", "lib", "components", ":(glob)scripts/*.ts"], { encoding: "utf8" }).trim().split("\n");
assert.ok(files.length >= 6, `scan read ${files.length} files`);
for (const f of files) {
  const src = readFileSync(f, "utf8");
  for (const m of src.matchAll(/effectiveGreeting\(/g)) assert.doesNotMatch(src.slice(m.index, m.index + 500).split(";")[0].replace(/spokenCompanyName\(\{[^}]*\}/g, ""), /displayName/, f);
}
for (const f of ["lib/greeting-warm.ts", "app/api/agent/greeting-audio/route.ts", "lib/agent/session-config/inbound.ts", "lib/agent/session-instructions-load.ts", "lib/agent/resolve.ts", "app/[locale]/dashboard/config/config-page.tsx", "app/admin/users/[userId]/admin-config-page.tsx"]) {
  assert.match(readFileSync(f, "utf8"), /spokenCompanyName\(/, `${f}: the one rule`);
}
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

// The settings panel: the account's name while the sheet has none (case 1), the line only without any (case 2).
const panel = (sheetName: string, accountName: string) =>
  renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: "en", messages: JSON.parse(readFileSync("messages/en.json", "utf8")), timeZone: "UTC" } as never,
      createElement(PersonaPanel, { form: { business: { identity: { name: sheetName } } }, accountName, persona: P({ primaryLanguage: "en" }), onPersonaChange: () => {}, onAddBusinessName: () => {}, isAdmin: false } as never),
    ),
  ).replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
assert.ok(panel("", "Mock Studio").includes("you've reached Mock Studio") && !panel("", "Mock Studio").includes(LINE.en), "case 1");
assert.ok(panel("  ", "").includes(LINE.en), "case 2");
assert.ok(panel("Demo Salon", "Mock Studio").includes("you've reached Demo Salon"), "the sheet first");

// The rule, its read faked.
async function rule() {
  const A = { id: "a", displayName: " Mock\n Person " };
  const reads: string[] = [];
  const reader = (read: (id: string) => Promise<boolean>, timeoutMs = 1000) =>
    spokenCompanyNameReader({ read: (id) => { reads.push(id); return read(id); }, timeoutMs });
  const yes = async () => true;
  const no = async () => false;

  assert.deepEqual(await reader(yes)(A, named), { name: "Demo Salon", withheld: "" }, "the sheet's name first");
  for (const displayName of ["", "  ", null]) assert.deepEqual(await reader(yes)({ id: "a", displayName }, null), { name: "", withheld: "" });
  assert.equal(reads.length, 0, "a name in the sheet, or none on the account: nothing is read");

  assert.deepEqual(await reader(no)(A, null), { name: "Mock Person", withheld: "" }, "case 1: no Google sign-up → the account's name");
  const google = reader(yes);
  assert.deepEqual(await google(A, null), { name: "", withheld: "Mock Person" }, "case 2: Google sign-up → no name");
  reads.length = 0;
  await google(A, null);
  assert.equal(reads.length, 0, "a Google sign-up found once is not read again");

  // A failed or a stalled read: the name is said, within the limit; no account detail in the log.
  const realError = console.error;
  const errors: string[] = [];
  console.error = (...a: unknown[]) => void errors.push(a.join(" "));
  try {
    assert.equal((await reader(async () => { throw new Error("mock failure Mock Person"); })(A, null)).name, "Mock Person", "a failed read");
    assert.equal((await reader(() => { throw new Error("mock failure (sync)"); })(A, null)).name, "Mock Person", "a failed read (sync)");
  } finally {
    console.error = realError;
  }
  assert.equal(errors.length, 2);
  assert.ok(errors.every((e) => !e.includes("Mock Person")));
  const t0 = Date.now();
  assert.equal((await reader(() => new Promise(() => {}), 30)(A, null)).name, "Mock Person", "a read that never ends");
  assert.ok(Date.now() - t0 < 1000, "bounded");

  // Two readers at once share one read; a slow one still serves the next greeting.
  let end: (v: boolean) => void = () => {};
  reads.length = 0;
  const slow = reader(() => new Promise<boolean>((r) => (end = r)), 20);
  const [x, y] = await Promise.all([slow(A, null), slow(A, null)]);
  assert.deepEqual([x.name, y.name, reads.length], ["Mock Person", "Mock Person", 1], "one read, one answer");
  end(true);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await slow(A, null)).name, "", "found after the limit: known from then on");
}

rule().then(
  () => {
    console.log("ALL GREETING-COMPANY-NAME TESTS PASSED");
    process.exit(0);
  },
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

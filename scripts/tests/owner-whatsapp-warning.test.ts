// The owner's WhatsApp number in the settings: the server alone says it can't
// receive messages, or refuses a new one; the page shows it on the field.
// Mock data only. Run with:  npx tsx scripts/tests/owner-whatsapp-warning.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { NextIntlClientProvider, useTranslations } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { NotifsPanel } from "../../app/[locale]/dashboard/config/notifs-panel";

const messages = (l: string) => JSON.parse(readFileSync(`messages/${l}.json`, "utf8"));
const OLD = "+0500000000";
const render = (l: string, typed: string, facts: { ownerWhatsappInvalid?: boolean; ownerWhatsappRefused?: boolean }) => {
  const Panel = () => createElement(NotifsPanel, { form: { ownerWhatsapp: typed, transferNumber: "", reminderEnabled: false, ownerDigestEnabled: true }, update: () => {}, t: useTranslations("DashboardConfig"), ownerWhatsappSaved: OLD, ...facts } as never);
  return renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: l, messages: messages(l), timeZone: "UTC" } as never, createElement(Panel)));
};
const input = (html: string) => /<input[^>]*type="tel"[^>]*>/.exec(html)![0];

for (const l of ["fr", "en", "he"]) {
  const T = messages(l).DashboardConfig;
  const text = (s: string) => s.replaceAll("'", "&#x27;");

  const warned = render(l, OLD, { ownerWhatsappInvalid: true });
  assert.ok(warned.includes("data-channel-warning") && warned.includes(text(T.ownerWhatsappInvalid)) && warned.includes(T.ownerWhatsappFix), `${l}: warning and its action`);
  assert.doesNotMatch(input(warned), /aria-invalid/, `${l}: another field's refused save must not land here`);
  const problem = /<p id="([^"]+-problem)"/.exec(warned)![1];
  assert.ok(input(warned).includes(problem), `${l}: read with the field`);

  // The browser never judges: the same number without the server's fact, nothing.
  assert.doesNotMatch(render(l, OLD, {}), /data-channel-(warning|error)/, l);
  assert.doesNotMatch(render(l, "+33600000000", { ownerWhatsappInvalid: true }), /data-channel-warning/, `${l}: another number typed`);

  const refused = render(l, "0600000000", { ownerWhatsappInvalid: true, ownerWhatsappRefused: true });
  assert.ok(refused.includes("data-channel-error") && refused.includes(text(T.ownerWhatsappRefused)), l);
  assert.doesNotMatch(refused, /data-channel-warning/, l);
  assert.match(input(refused), /aria-invalid="true"/, l);

  // A number is never cut between two lines, and reads left to right in Hebrew.
  for (const k of ["ownerWhatsappInvalid", "ownerWhatsappRefused"]) {
    const numbers = (T[k] as string).match(/\+[\d\s]+\d/g)!;
    assert.equal(numbers.length, 2, `${l} ${k}`);
    for (const n of numbers) {
      assert.doesNotMatch(n, / /, `${l} ${k}: ${n}`);
      if (l === "he") assert.ok(T[k].includes(`\u2066${n}\u2069`), `${k}: ${n}`);
    }
  }
}

// An untouched number is never sent back: an old wrong one can't block another save.
const form = readFileSync("app/[locale]/dashboard/config-form.tsx", "utf8");
assert.match(form, /ownerWhatsappInvalid: _servedFact, ownerWhatsapp, transferNumber, \.\.\.rest \} = form;/);
assert.match(form, /\.\.\.\(ownerWhatsapp !== ownerWhatsappBase \? \{ ownerWhatsapp \} : \{\}\)/);
assert.match(form, /data\?\.error === "invalid_owner_whatsapp"\) \{\s*setOwnerWhatsappRefused\(true\);\s*setActiveTile\("notifs"\);[^}]*setError\(t\("saveStoppedOwnerWhatsapp"\)\);/);

// The first display and the checklist use the server's own check, for the owner and for an admin.
for (const f of ["app/[locale]/dashboard/config/config-page.tsx", "app/admin/users/[userId]/admin-config-page.tsx"]) assert.match(readFileSync(f, "utf8"), /ownerWhatsappInvalid: ownerWhatsappInvalid\(config\.ownerWhatsapp\)/, f);
assert.match(readFileSync("app/[locale]/dashboard/config/config-page.tsx", "utf8"), /whatsappSet = Boolean\(config\?\.ownerWhatsapp\?\.trim\(\)\.length\) && !ownerWhatsappInvalid\(config\?\.ownerWhatsapp\)/);

// On a phone the save button goes under a refusal, and stays beside the usual short line.
assert.match(form, /error\s*\? "flex-col [^"]*sm:flex-row[^"]*"\s*: "gap-4 rounded-full/);

console.log("owner-whatsapp-warning: OK");

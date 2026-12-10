// PROBE: what the web does TODAY with a call-end payload that reports an
// unconfirmed write (`unconfirmedWrites`): the body parser drops the key and
// the owner recap texts (WhatsApp, e-mail) carry no line about it.
// Mock data only (+1555, "Demo Salon").
// Run with:  npx tsx scripts/tests/owner-recap-unconfirmed.test.ts

import assert from "node:assert/strict";

import { parseCallEndBody } from "../../lib/call-end-body";
import { ownerRecapText, type RecapStrings } from "../../lib/owner-recap-email";
import { ownerRecapWhatsAppText } from "../../lib/owner-recap-whatsapp";

const t: RecapStrings = (key, vars) =>
  ({ heading: "📞 Nouvel appel reçu", caller: `Appelant : ${vars?.number ?? ""}`, unknownNumber: "numéro inconnu" })[key as string] ?? key;

const body = {
  fromNumber: "+15550001111",
  transcript: [{ role: "user", text: "bonjour" }],
  unconfirmedWrites: [{ tool: "book", outcome: "not_known", date: "2026-12-14", time: "14:30" }],
};
const parsed = parseCallEndBody(body) as unknown as Record<string, unknown>;
assert.ok(!("unconfirmedWrites" in parsed), "probe: the parser drops the key today");

const wa = ownerRecapWhatsAppText({ forOwner: "Mock recap", fromNumber: "+15550001111" }, t);
assert.ok(!wa.includes("vérifier"), "probe: no line in the WhatsApp text today");
const mail = ownerRecapText({ locale: "fr", forOwner: "Mock recap", fromNumber: "+15550001111", businessName: "Demo Salon" }, t);
assert.ok(!mail.includes("vérifier"), "probe: no line in the e-mail text today");

console.log("owner-recap-unconfirmed probe: today the key is dropped and no line is shown");

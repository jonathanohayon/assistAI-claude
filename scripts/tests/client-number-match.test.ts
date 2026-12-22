// The one comparison of client numbers (lib/client-number-match.ts). PURE.
// Made-up numbers only.
// Run with:  npx tsx scripts/tests/client-number-match.test.ts

import assert from "node:assert/strict";

import { clientNumberKey, textHasNumber } from "../../lib/client-number-match";

const same = (...forms: string[]) => {
  const keys = forms.map(clientNumberKey);
  assert.ok(keys[0], forms[0]);
  for (const [i, k] of keys.entries()) assert.equal(k, keys[0], forms[i]);
};
same("0500000123", "050-000-0123", "050 000 0123", "+972500000123", "+972 50-000-0123", "00972500000123", "972500000123", "+972 (0)50 000 0123", "\u2066+972500000123\u2069");
same("+33600000012", "0033 6 00 00 00 12", "+33 (0)6 00 00 00 12", "33600000012");
same("0600000012", "06 00 00 00 12", "06.00.00.00.12");
same("+1 (555) 555-0123", "+15555550123");
assert.notEqual(clientNumberKey("+33600000012"), clientNumberKey("0600000012"), "known limit: two forms of one French number");

// Not a whole number: nothing to compare.
for (const v of ["", "unknown", "anonymous", "5", "0123", "000123", "+972", undefined, null, 972500000123]) assert.equal(clientNumberKey(v), null, String(v));

const key = clientNumberKey("0500000123")!;
const booked = (tel: string) => `Soin du visage\nCentre : Paris\nTel : ${tel}\nEmail : dana@example.com`;
for (const tel of ["0500000123", "+972500000123", "050-000-0123"]) assert.ok(textHasNumber(booked(tel), key), tel);
for (const text of [
  "Dana 050 000 0123", // typed by the owner, no "Tel" line
  "0500000123, rappeler",
  "Dana 0500000123 14:30",
  "050–000–0123",
  "Tel :&nbsp;050&nbsp;000&nbsp;0123<br>Email : x",
  '<a href="#">0500000123</a>',
  "Tel : 0500000999 / 0500000123",
]) assert.ok(textHasNumber(text, key), text);
for (const text of [undefined, null, "", "Rendez-vous", "Tel : 0500000124", "Tel : 05000001234", "Tel : 10500000123", "dossier 0500000123456", "050000\n0123"]) assert.ok(!textHasNumber(text, key), String(text));

// A "Tel" line is the client's: another number in the notes is not.
const noted = "Venir avec Sam 0500000777\nTel : 0500000123";
assert.ok(textHasNumber(noted, key));
assert.ok(!textHasNumber(noted, clientNumberKey("0500000777")!));
assert.ok(textHasNumber("Hotel : 0500000123", key), "not a Tel line: the whole text counts");

// The last digits alone are never a match, even seven or more of them.
for (const part of ["0000123", "500000123"]) assert.ok(!textHasNumber(booked("0500000123"), clientNumberKey(part)!), part);
console.log("client-number-match: ok");

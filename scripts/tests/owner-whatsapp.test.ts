// The owner's WhatsApp number: what a save accepts, and when the stored one is
// reported as unable to receive messages (lib/owner-whatsapp.ts). The three
// routes, on real rows: scripts/tests/owner-whatsapp-db.test.ts.
import assert from "node:assert/strict";

import { localNumberRule, type LocalNumberRule } from "../../lib/local-number-rule";
import { ownerWhatsappInvalid, parseOwnerWhatsapp } from "../../lib/owner-whatsapp";

const REFUSED = { ok: false, error: "invalid_owner_whatsapp" };

// The account's rule: a WhatsApp number of its own counts like any other.
assert.equal(localNumberRule("Asia/Jerusalem", ["whatsapp:+33100000012"]), "unknown");
assert.equal(localNumberRule("Asia/Jerusalem", ["whatsapp:+972500000000", "whatsapp:+15550100123"]), "israeli");

async function main() {
  let reads = 0;
  const parse = (raw: unknown, rule: LocalNumberRule | "unreadable" = "israeli", stored = "") =>
    parseOwnerWhatsapp(raw, stored, async () => {
      reads++;
      if (rule === "unreadable") throw new Error("mock: numbers not readable");
      return rule;
    });
  const saved = (value: string) => ({ ok: true, value });

  // International: the same on every account, and the account is not read.
  for (const rule of ["israeli", "unknown"] as const) {
    for (const raw of ["+972500000123", " +972 50-000-0123 ", "00972500000123", "+972.50.000.0123", "whatsapp:+972500000123", "\u2066+972500000123\u2069"])
      assert.deepEqual(await parse(raw, rule), saved("+972500000123"), JSON.stringify(raw));
    assert.deepEqual(await parse("+33 6 00 00 00 12", rule), saved("+33600000012"));
    assert.deepEqual(await parse("+1 (555) 010-0123", rule), saved("+15550100123"));
    for (const raw of ["", "   "]) assert.deepEqual(await parse(raw, rule), saved(""), "cleared");
    // Never stored wrong; no country guessed.
    for (const raw of ["+33 (0)6 00 00 00 12", "+972 (0)50 000 0123", "0033 ( 0 ) 6 00 00 00 12", "+330600000012", "+9720500000123", "+0500000123", "972500000123", "500000123", "+123", "hello", "+972 50 000 0123 x", null, 5])
      assert.deepEqual(await parse(raw, rule), REFUSED, JSON.stringify(raw));
  }
  assert.equal(reads, 0, "the account's rule is read for a local number only");

  // "0…": completed on an Israeli account, refused anywhere else.
  for (const raw of ["0500000123", "050-000-0123", "(050) 000 0123"]) {
    assert.deepEqual(await parse(raw), saved("+972500000123"));
    assert.deepEqual(await parse(raw, "unknown"), REFUSED);
    assert.deepEqual(await parse(raw, "unreadable"), REFUSED);
  }
  for (const [raw, value] of [["03-000-0123", "+97230000123"], ["02 000 0123", "+97220000123"], ["090000123", "+97290000123"]]) assert.deepEqual(await parse(raw), saved(value));
  // Could be French (an account that never set its zone counts as Israeli), or no number at all.
  for (const raw of ["06 00 00 00 12", "07 00 00 00 12", "0770000123", "01 00 00 00 12", "05000001234", "050000012", "05000", "0300001234", "030000123456"])
    assert.deepEqual(await parse(raw), REFUSED, raw);

  // The stored value sent back as it is: kept, even a wrong one. Anything else is judged.
  assert.deepEqual(await parse("+0500000123", "unknown", "+0500000123"), saved("+0500000123"));
  assert.deepEqual(await parse("+0500000124", "unknown", "+0500000123"), REFUSED);
  assert.deepEqual(await parse("0500000123", "israeli", "+0500000123"), saved("+972500000123"), "typed again: repaired");
  assert.deepEqual(await parse("", "unknown", "+0500000123"), saved(""), "a wrong one can be cleared");

  for (const ok of [null, undefined, "", "  ", "+972500000123", "+33600000012", "+15550100123"]) assert.equal(ownerWhatsappInvalid(ok), false, String(ok));
  for (const bad of ["+0500000123", "+330600000012", "+9720500000123", "+123456"]) assert.equal(ownerWhatsappInvalid(bad), true, bad);
  console.log("owner-whatsapp: ok");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

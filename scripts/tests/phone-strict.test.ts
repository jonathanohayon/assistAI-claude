// normalizePhoneStrict (lib/phone-utils.ts): one person has one number.
// "+33 (0)6…" used to keep its 0 and become another number.
// Run with:  npx tsx scripts/tests/phone-strict.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { parseAdminPhoneNumbers } from "../../lib/admin-phone-numbers";
import { callerIsAccountStaff } from "../../lib/caller-staff";
import { validateContacts } from "../../lib/campaigns/validate";
import { normalizePhoneStrict } from "../../lib/phone-utils";

type Row = { typed: string; app: string | null; core: string | null; why?: string };
const { rows } = JSON.parse(readFileSync(new URL("./fixtures/phone-examples.json", import.meta.url), "utf8")) as { rows: Row[] };
assert.ok(rows.length > 25, "presence control: the table is read");

// ── The table shared with the call-centres app ────────────────────────
for (const row of rows) {
  assert.equal(normalizePhoneStrict(row.typed), row.core, JSON.stringify(row.typed));
  if (row.app !== row.core) assert.ok(row.why, `a difference must say why: ${JSON.stringify(row.typed)}`);
  // What the core keeps stays the same when it is read again.
  if (row.core) assert.equal(normalizePhoneStrict(row.core), row.core);
}

// ── France and Israel: which lengths are real ─────────────────────────
const digits = (n: number) => "2".repeat(n);
const lengths = (prefix: string) => Array.from({ length: 15 }, (_, i) => i + 1).filter((n) => normalizePhoneStrict(prefix + digits(n)) !== null);
assert.deepEqual(lengths("+33"), [9]);
assert.deepEqual(lengths("+972"), [8, 9]);
// Israeli service numbers (1-800, 1-700) have 10 digits.
assert.equal(normalizePhoneStrict("+972 1-700-000-456"), "+9721700000456");
assert.equal(normalizePhoneStrict("+972 1-800-000-12"), null);
// The bracketed 0 is dropped only right after the country code.
assert.equal(normalizePhoneStrict("+33 6 (0) 39 98 00 13"), null);

// ── Every other country: "(0)" right after the code is refused, because
// some drop that 0 (the UK) and some keep it (Italy). The rest is
// byte-identical to the rule before.
const before = (raw: string): string | null => {
  let s = raw.trim().replace(/[\s\-.()/]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  return /^\+[1-9]\d{7,14}$/.test(s) ? s : null;
};
let compared = 0;
for (let code = 1; code <= 999; code++) {
  if (/^33|^972$/.test(String(code))) continue;
  for (const sign of ["+", "00"]) {
    for (const rest of ["6 5550 0100", "06 5550 0100", "(0)6 5550 0100", "(0)20-7946-0958", "12", "123456789012345"]) {
      const typed = `${sign}${code} ${rest}`;
      assert.equal(normalizePhoneStrict(typed), rest.startsWith("(0)") ? null : before(typed), typed);
      compared++;
    }
  }
}
assert.ok(compared > 10_000, "presence control");

for (const typed of ["(+44) (0)20 7946 0958", "+44 ( 0 ) 20 7946 0958", "0044(0)2079460958", "+1-268 (0) 464 1234"]) assert.equal(normalizePhoneStrict(typed), null, typed);
// Brackets around an area code are not a "(0)".
assert.equal(normalizePhoneStrict("+39 (06) 5550 0100"), "+390655500100");
assert.equal(normalizePhoneStrict("+1 (555) 000-0001"), "+15550000001");

// ── The three users of the rule ───────────────────────────────────────
{
  const { accepted, rejected } = validateContacts([
    { phoneNumber: "+33 6 39 98 00 13" },
    { phoneNumber: "+33 (0)6 39 98 00 13" },
    { phoneNumber: "+33612345" },
  ]);
  assert.deepEqual(accepted.map((c) => c.phoneNumber), ["+33639980013"]);
  assert.deepEqual(rejected.map((r) => [r.row, r.reason]), [[2, "duplicate"], [3, "invalid_phone"]]);

  const staff = { caller: "+33639980013", ownerWhatsapp: "+33 (0)6 39 98 00 13", env: {} };
  assert.equal(callerIsAccountStaff(staff), true, "compared in the clean form");
  // The settings routes strip the brackets themselves before saving, so the
  // stored value may already be the wrong number: not repaired here.
  assert.equal(callerIsAccountStaff({ ...staff, ownerWhatsapp: "+330639980013" }), false);
  assert.deepEqual([...parseAdminPhoneNumbers("+33 (0)6 39 98 00 13,+972 (0)55 555 0100").numbers], ["+33639980013", "+972555550100"]);
}

console.log("phone-strict: ok");

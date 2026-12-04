// `callerIsAccountStaff` (lib/caller-staff.ts) and its env reader
// ADMIN_PHONE_NUMBERS (lib/admin-phone-numbers.ts): the inbound payload's
// flag that makes the worker play the OWNER variant of the provider-refusal
// message (A2b). The payload side (served on every inbound case, never on
// campaign / outbound test) is proven by scripts/caller-staff-db.sh.
// Mock data only (+1555…).
// Run with:  npx tsx scripts/tests/caller-staff.test.ts

import assert from "node:assert/strict";

import { adminPhoneNumbers, parseAdminPhoneNumbers, resetAdminPhoneNumbersReport } from "../../lib/admin-phone-numbers";
import { callerIsAccountStaff, callerIsAccountStaffSafely } from "../../lib/caller-staff";

const OWNER = "+15550000001";
const ADMIN = "+15550000009";
const STRANGER = "+15550000002";
const NO_ADMINS: Record<string, string | undefined> = {};
const ADMINS: Record<string, string | undefined> = { ADMIN_PHONE_NUMBERS: ` ${ADMIN} , +15550000008` };

// ── The owner's number → true (normalised on both sides) ──────────────
assert.equal(callerIsAccountStaff({ caller: OWNER, ownerWhatsapp: OWNER, env: NO_ADMINS }), true);
assert.equal(callerIsAccountStaff({ caller: OWNER, ownerWhatsapp: "+1 (555) 000-0001", env: NO_ADMINS }), true);
assert.equal(callerIsAccountStaff({ caller: OWNER, ownerWhatsapp: "001 555 000 0001", env: NO_ADMINS }), true);
assert.equal(callerIsAccountStaff({ caller: `whatsapp:${OWNER}`, ownerWhatsapp: OWNER, env: NO_ADMINS }), true);

// ── An admin number from ADMIN_PHONE_NUMBERS → true, on any account ──
assert.equal(callerIsAccountStaff({ caller: ADMIN, ownerWhatsapp: OWNER, env: ADMINS }), true);
assert.equal(callerIsAccountStaff({ caller: ADMIN, ownerWhatsapp: "", env: ADMINS }), true);
assert.equal(callerIsAccountStaff({ caller: "+15550000008", ownerWhatsapp: null, env: ADMINS }), true);

// ── A stranger → false ────────────────────────────────────────────────
assert.equal(callerIsAccountStaff({ caller: STRANGER, ownerWhatsapp: OWNER, env: ADMINS }), false);
// An account without an owner number never matches an unknown caller.
assert.equal(callerIsAccountStaff({ caller: STRANGER, ownerWhatsapp: "", env: NO_ADMINS }), false);

// ── No caller number (web LiveTest, call_me) → false ─────────────────
for (const caller of [null, undefined, "", "   "]) {
  assert.equal(callerIsAccountStaff({ caller, ownerWhatsapp: OWNER, env: ADMINS }), false, `caller ${JSON.stringify(caller)}`);
}
// An unparsable caller (no country code) never equals an unparsable owner.
assert.equal(callerIsAccountStaff({ caller: "0500000000", ownerWhatsapp: "0500000000", env: NO_ADMINS }), false);
assert.equal(callerIsAccountStaff({ caller: "anonymous", ownerWhatsapp: "anonymous", env: NO_ADMINS }), false);

// ── A malformed ADMIN_PHONE_NUMBERS: invalid entries ignored, ONE error ──
{
  const parsed = parseAdminPhoneNumbers(`garbage, ${ADMIN},0500000000,,+12`);
  assert.deepEqual([...parsed.numbers], [ADMIN]);
  assert.equal(parsed.invalid, 3);
  assert.deepEqual([...parseAdminPhoneNumbers(undefined).numbers], []);
  assert.deepEqual([...parseAdminPhoneNumbers("").numbers], []);

  resetAdminPhoneNumbersReport();
  const errors: string[] = [];
  const env = { ADMIN_PHONE_NUMBERS: `garbage,${ADMIN},0500000000` };
  for (let i = 0; i < 3; i++) assert.deepEqual([...adminPhoneNumbers(env, (l) => errors.push(l))], [ADMIN]);
  assert.equal(errors.length, 1, "one console error per distinct value");
  assert.match(errors[0], /ADMIN_PHONE_NUMBERS: 2 invalid entries ignored/);
  assert.ok(!errors[0].includes("0500000000") && !errors[0].includes("garbage"), "no entry value in the log");
  // A valid list logs nothing.
  resetAdminPhoneNumbersReport();
  adminPhoneNumbers(ADMINS, (l) => errors.push(l));
  assert.equal(errors.length, 1);
  // Only garbage: nobody is an admin.
  resetAdminPhoneNumbersReport();
  const quiet = () => {};
  assert.equal(adminPhoneNumbers({ ADMIN_PHONE_NUMBERS: "x,y" }, quiet).size, 0);
  // The valid entry of a malformed list still counts for the flag.
  const origError = console.error;
  console.error = () => {};
  try {
    resetAdminPhoneNumbersReport();
    assert.equal(callerIsAccountStaff({ caller: ADMIN, ownerWhatsapp: "", env: { ADMIN_PHONE_NUMBERS: `nope,${ADMIN}` } }), true);
    assert.equal(callerIsAccountStaff({ caller: STRANGER, ownerWhatsapp: "", env: { ADMIN_PHONE_NUMBERS: "nope" } }), false);
  } finally {
    console.error = origError;
  }
}

// ── Any error → false, never a throw (throw injection) ────────────────
{
  const boom = () => {
    throw new Error("injected");
  };
  assert.equal(callerIsAccountStaffSafely({ caller: OWNER, ownerWhatsapp: OWNER }, boom), false);
  // The env read itself throwing (the real decision, not a stub).
  const throwingEnv = new Proxy({} as Record<string, string | undefined>, {
    get() {
      throw new Error("injected env");
    },
  });
  assert.throws(() => callerIsAccountStaff({ caller: STRANGER, ownerWhatsapp: OWNER, env: throwingEnv }));
  assert.equal(callerIsAccountStaffSafely({ caller: STRANGER, ownerWhatsapp: OWNER, env: throwingEnv }), false);
  // A non-boolean from the decision is not "true".
  assert.equal(callerIsAccountStaffSafely({ caller: OWNER, ownerWhatsapp: OWNER }, () => "yes" as unknown as boolean), false);
  // The real decision through the wrapper.
  assert.equal(callerIsAccountStaffSafely({ caller: OWNER, ownerWhatsapp: OWNER, env: NO_ADMINS }), true);
  // A non-string owner value (bad row) does not throw: false.
  assert.equal(callerIsAccountStaffSafely({ caller: STRANGER, ownerWhatsapp: 42 as unknown as string, env: NO_ADMINS }), false);
}

console.log("CALLER-STAFF TESTS PASSED");

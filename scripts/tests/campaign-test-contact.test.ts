// lib/campaigns/test-contact.ts: the ONE rule that recognises a campaign test
// call's contact (vars.__test = "true"), as a predicate (campaign-result) and
// as a SQL condition (status relaunch), plus the vars the test call writes.
// The behaviour through the routes is scripts/tests/campaign-test-contact-db.test.ts.
// Run with:  npx tsx scripts/tests/campaign-test-contact.test.ts

import assert from "node:assert/strict";

import { PgDialect } from "drizzle-orm/pg-core";

import { isTestContact, notTestContactSql, TEST_CONTACT_VALUE, TEST_CONTACT_VAR, testContactVars } from "../../lib/campaigns/test-contact";
import { validateContacts } from "../../lib/campaigns/validate";

// The marker is the one already stored in production rows: it must not move.
assert.equal(TEST_CONTACT_VAR, "__test");
assert.equal(TEST_CONTACT_VALUE, "true");

// What the test call writes: exactly the marker, a fresh object each time.
assert.deepEqual(testContactVars(), { __test: "true" });
assert.notEqual(testContactVars(), testContactVars());
assert.equal(isTestContact(testContactVars()), true, "the written vars are recognised");
console.log("  ok testContactVars: { __test: 'true' }, fresh object, recognised");

// The predicate: the exact string value only.
for (const vars of [{ __test: "true" }, { __test: "true", city: "Mockville" }])
  assert.equal(isTestContact(vars), true, JSON.stringify(vars));
for (const vars of [
  {},
  { city: "Mockville" },
  { __test: "false" },
  { __test: "TRUE" },
  { __test: "" },
  { __test: true },
  { __test: 1 },
  { test: "true" },
  { "__test ": "true" },
  null,
  undefined,
  "__test",
  '{"__test":"true"}',
  ["__test", "true"],
  [{ __test: "true" }],
  0,
])
  assert.equal(isTestContact(vars), false, JSON.stringify(vars));
console.log("  ok isTestContact: true only for an object whose __test is the string 'true'");

// The SQL condition: no parameter, null-safe (a missing key is NOT a test contact).
const q = new PgDialect().sqlToQuery(notTestContactSql());
assert.equal(q.sql, "(vars->>'__test') IS DISTINCT FROM 'true'");
assert.deepEqual(q.params, []);
assert.notEqual(notTestContactSql(), notTestContactSql(), "a fresh SQL object each call");
console.log(`  ok notTestContactSql: ${q.sql}, no parameter`);

// An import can never write the marker: a file column named __test is dropped,
// the contact and its other columns are kept.
const imported = validateContacts([
  { phoneNumber: "+15550109001", contactName: "Mock Contact", vars: { __test: "true", " __test ": "true", city: "Mockville", test: "true" } },
]);
assert.deepEqual(imported.rejected, []);
assert.deepEqual(imported.accepted.map((c) => c.vars), [{ city: "Mockville", test: "true" }]);
assert.equal(isTestContact(imported.accepted[0].vars), false);
console.log("  ok an imported __test column is dropped: a real contact is never taken for a test contact");

console.log("ALL CAMPAIGN TEST CONTACT TESTS PASSED");

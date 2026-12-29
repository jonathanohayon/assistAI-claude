// What an order keeps of the provider's answer: one writer
// (lib/payment-return.ts answerToKeep). The database part (an order whose
// account is gone) is in lock-order-db, case 5.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

import { PgDialect } from "drizzle-orm/pg-core";

import { answerToKeep } from "../../lib/payment-return";

const raw = { CCode: "0", Id: "mock-1", Amount: "89.00", Coin: "3", ClientName: "Mock", L4digit: "0000", Token: "mock-token" };
const { sql, params } = new PgDialect().sqlToQuery(answerToKeep(raw));
assert.match(sql, /^CASE WHEN "payment_orders"."user_id" IS NULL THEN \$1::jsonb ELSE \$2::jsonb END$/);
assert.deepEqual(params.map((p) => JSON.parse(String(p))), [{ CCode: "0", Id: "mock-1", Amount: "89.00", Coin: "3" }, raw]);
const odd = new PgDialect().sqlToQuery(answerToKeep({ CCode: "0", Id: "Mock Payer" })).params[0];
assert.deepEqual(JSON.parse(String(odd)), { CCode: "0" }, "a field that is not a code or a number is left out");

const writes = execFileSync("git", ["grep", "-nE", "rawResponse:|raw_response *=", "--", "app", "lib"], { encoding: "utf8" })
  .split("\n")
  .filter((l) => l && !/\.(md|sql):/.test(l) && !l.startsWith("lib/db/schema.ts:"));
const others = writes.filter((l) => !/rawResponse: (answerToKeep\(|null\b)/.test(l));
assert.deepEqual(others, [], "raw_response is written through answerToKeep only");
assert.ok(writes.length >= 4, `presence: the writes are read (${writes.length})`);

console.log("ok: an order without an account keeps the accounting fields only, through one writer");

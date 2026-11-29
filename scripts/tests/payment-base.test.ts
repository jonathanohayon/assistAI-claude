// The HYP return URLs never start with "undefined": a missing / unusable
// public base refuses the payment BEFORE anything is written or sent to HYP.
//
// Run with: npx tsx scripts/tests/payment-base.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PAYMENT_BASE_ALERT, PAYMENT_BASE_UNAVAILABLE, hypReturnUrls, paymentReturnBase } from "../../lib/payment-base";

const ROOT = join(__dirname, "..", "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

// 1. The base: only an absolute https origin (or http on localhost).
const ok: Array<[string, string]> = [
  ["https://aitamara.com", "https://aitamara.com"],
  ["https://aitamara.com/", "https://aitamara.com"],
  ["  https://aitamara.com//  ", "https://aitamara.com"],
  ["https://aitamara.example.com:8443", "https://aitamara.example.com:8443"],
  ["http://localhost:3000", "http://localhost:3000"],
  ["http://127.0.0.1:3000", "http://127.0.0.1:3000"],
  ["http://app.example.test", "http://app.example.test"],
  ["http://shop.example", "http://shop.example"],
];
for (const [raw, want] of ok) assert.equal(paymentReturnBase({ APP_URL: raw }), want, raw);
const refused = [
  undefined,
  "",
  "   ",
  "undefined",
  "null",
  "aitamara.com",
  "/api",
  "http://aitamara.com",
  "http://aitamara.com.evil",
  "http://test.aitamara.com",
  "ftp://aitamara.com",
  "javascript:alert(1)",
  "https://aitamara.com/app",
  "https://aitamara.com?x=1",
  "https://aitamara.com#x",
  "https://user:pass@aitamara.com",
];
for (const raw of refused) assert.equal(paymentReturnBase({ APP_URL: raw }), null, String(raw));
console.log(`ok: the base (${ok.length} accepted, ${refused.length} refused)`);

// 2. The URLs on a usable base: exactly the strings the routes built before.
const base = "https://aitamara.com";
assert.deepEqual(hypReturnUrls(base, "fr"), {
  successUrl: "https://aitamara.com/api/dashboard/hyp/callback?locale=fr",
  cancelUrl: "https://aitamara.com/api/dashboard/hyp/callback?locale=fr&cancelled=1",
});
console.log("ok: the return URLs are byte-identical to the old ones on a usable base");

// 3. Both payment paths: no raw APP_URL concatenation left; the refusal
//    (503 + the alert) comes BEFORE the order insert and before HYP is called.
for (const file of ["app/api/dashboard/hyp/create-payment/route.ts", "lib/order-create.ts"]) {
  const s = src(file);
  assert.doesNotMatch(s, /process\.env\.APP_URL/, `${file}: no raw APP_URL`);
  assert.doesNotMatch(s, /base \+ "\/api\//, `${file}: no string concatenation on the base`);
  const check = s.indexOf("paymentReturnBase(");
  const insert = s.indexOf(".insert(paymentOrders)", check === -1 ? 0 : 0);
  const hyp = s.indexOf("createPaymentUrl(");
  assert.ok(check !== -1, `${file}: calls paymentReturnBase`);
  // The products path inserts once; the legacy route inserts once.
  const lastInsert = s.lastIndexOf(".insert(paymentOrders)");
  assert.ok(check < lastInsert && check < hyp, `${file}: the base check precedes the insert and the HYP call`);
  assert.ok(insert !== -1, `${file}: still inserts the order`);
  assert.match(s, /alertAdmins\(PAYMENT_BASE_ALERT\)/, `${file}: alerts the admins`);
  assert.match(s, /PAYMENT_BASE_UNAVAILABLE/, `${file}: answers the stable code`);
}
console.log("ok: both payment paths refuse before writing or calling HYP");

// 4. The alert names no customer data, and is deduped daily.
assert.equal(PAYMENT_BASE_ALERT.dedupMs, 24 * 60 * 60 * 1000);
assert.doesNotMatch(PAYMENT_BASE_ALERT.body, /@|\+\d{6,}/, "no e-mail / phone in the alert");
assert.equal(PAYMENT_BASE_UNAVAILABLE, "payment_base_unavailable");
console.log("ok: the alert");

console.log("\nALL PAYMENT BASE TESTS PASSED");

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
for (const [raw, want] of ok) assert.equal(paymentReturnBase("reception", { APP_URL: raw }), want, raw);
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
for (const raw of refused) assert.equal(paymentReturnBase("reception", { APP_URL: raw }), null, String(raw));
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
  // The products path writes its order through lib/order-pending.ts.
  const write = file === "lib/order-create.ts" ? "await openOrder(" : ".insert(paymentOrders)";
  const insert = s.indexOf(write);
  const hyp = s.indexOf("createPaymentUrl(");
  assert.ok(check !== -1, `${file}: calls paymentReturnBase`);
  // The products path inserts once; the legacy route inserts once.
  const lastInsert = s.lastIndexOf(write);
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

// 5. SITE4: the base is the PAYER's site.
{
  const HOSTS = "reception=app.example.com;leads=leads.example.com;vox=vox.example.com";
  // SITE_HOSTS unset: today's APP_URL rule for every site, byte-identical.
  for (const site of ["reception", "vox", "leads"] as const) {
    assert.equal(paymentReturnBase(site, { APP_URL: "https://aitamara.com/" }), "https://aitamara.com", `${site} unset: APP_URL`);
    assert.equal(paymentReturnBase(site, {}), null, `${site} unset + APP_URL unset: refused (503)`);
    assert.equal(paymentReturnBase(site, { APP_URL: "undefined" }), null, `${site}: unusable APP_URL refused`);
  }
  assert.deepEqual(hypReturnUrls(paymentReturnBase("reception", { APP_URL: "https://aitamara.com" }) as string, "he"), {
    successUrl: "https://aitamara.com/api/dashboard/hyp/callback?locale=he",
    cancelUrl: "https://aitamara.com/api/dashboard/hyp/callback?locale=he&cancelled=1",
  }, "reception, SITE_HOSTS unset: today's exact URLs");
  // SITE_HOSTS active: the payer's site origin, over APP_URL.
  const on = { SITE_HOSTS: HOSTS, APP_URL: "https://aitamara.com" };
  const vox = paymentReturnBase("vox", on);
  assert.equal(vox, "https://vox.example.com");
  assert.deepEqual(hypReturnUrls(vox as string, "fr"), {
    successUrl: "https://vox.example.com/api/dashboard/hyp/callback?locale=fr",
    cancelUrl: "https://vox.example.com/api/dashboard/hyp/callback?locale=fr&cancelled=1",
  }, "a vox payer returns to vox");
  assert.equal(paymentReturnBase("reception", on), "https://app.example.com", "reception: its first host");
  assert.equal(paymentReturnBase("leads", { SITE_HOSTS: HOSTS }), "https://leads.example.com", "the site origin needs no APP_URL");
  // A site absent from SITE_HOSTS: today's APP_URL rule (and its refusal).
  assert.equal(paymentReturnBase("vox", { SITE_HOSTS: "reception=app.example.com" }), null, "vox not served + APP_URL unset: refused");
  // Both call sites pass the payer's users.site.
  for (const file of ["app/api/dashboard/hyp/create-payment/route.ts", "lib/order-create.ts"]) {
    const s = src(file);
    assert.match(s, /site: users\.site/, `${file}: reads the payer's site`);
    assert.match(s, /paymentReturnBase\(accountSite\(user\.site\)/, `${file}: the base is on the payer's site`);
  }
  console.log("ok: SITE4, the return URLs are on the payer's site; unset = today's rule");
}

console.log("\nALL PAYMENT BASE TESTS PASSED");

// lib/site-paths.ts: the account's home and billing paths per site, and the
// source guard that keeps every server-built "/dashboard" account link of the
// e-mail / digest / payment builders in that helper.
//   - reception: today's exact paths (/dashboard, /dashboard/billing,
//     /<locale>/dashboard/billing);
//   - vox: VOX_PATHS' customer space (/<l>/compte/agents,
//     /<l>/compte/facturation), <l> = fr | en, anything else → fr;
//   - leads: reception's for now.
// Run with: npx tsx scripts/tests/site-paths.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { VOX_PATHS } from "../../components/vox/routes";
import { accountBillingPath, accountBillingPathLocalized, accountHomePath, SIGNED_OUT_PAYMENT, signedOutPaymentPath, voxAccountLocale } from "../../lib/site-paths";

const ROOT = new URL("../../", import.meta.url).pathname;

// ── Reception: byte-identical to before ─────────────────────────────────
for (const l of ["fr", "he", "en", null, undefined, "de"]) {
  assert.equal(accountHomePath("reception", l), "/dashboard");
  assert.equal(accountBillingPath("reception", l), "/dashboard/billing");
  assert.equal(accountHomePath("leads", l), "/dashboard", "leads: reception's home for now");
  assert.equal(accountBillingPath("leads", l), "/dashboard/billing", "leads: reception's billing for now");
}
for (const l of ["fr", "he", "en"]) {
  assert.equal(accountBillingPathLocalized("reception", l), `/${l}/dashboard/billing`);
  assert.equal(accountBillingPathLocalized("leads", l), `/${l}/dashboard/billing`);
}
console.log("ok: reception / leads paths unchanged");

// ── The HYP return for a DELETED account: the signed-out sign-in page ──
assert.deepEqual(SIGNED_OUT_PAYMENT, { accountGone: "account_gone", failed: "failed" });
for (const [token, q] of [
  [SIGNED_OUT_PAYMENT.accountGone, "account_gone"],
  [SIGNED_OUT_PAYMENT.failed, "failed"],
] as const) {
  for (const l of ["fr", "he", "en"]) {
    assert.equal(signedOutPaymentPath("reception", l, token), `/${l}/login?payment=${q}`);
    assert.equal(signedOutPaymentPath("leads", l, token), `/${l}/login?payment=${q}`, "leads: reception's sign-in");
  }
  assert.equal(signedOutPaymentPath("vox", "fr", token), `/fr/connexion?payment=${q}`);
  assert.equal(signedOutPaymentPath("vox", "en", token), `/en/connexion?payment=${q}`);
  assert.equal(signedOutPaymentPath("vox", "he", token), `/fr/connexion?payment=${q}`, "vox speaks fr / en");
}
console.log("ok: deleted-account return: reception / leads /<l>/login, vox /<fr|en>/connexion, ?payment=account_gone | failed");

// ── Vox: its own customer space, from VOX_PATHS ─────────────────────────
assert.equal(VOX_PATHS.agents, "/compte/agents");
assert.equal(VOX_PATHS.billing, "/compte/facturation");
assert.equal(accountHomePath("vox", "fr"), "/fr/compte/agents");
assert.equal(accountHomePath("vox", "en"), "/en/compte/agents");
assert.equal(accountBillingPath("vox", "en"), "/en/compte/facturation");
for (const l of ["he", null, undefined, "", "EN", "de"]) {
  assert.equal(voxAccountLocale(l), "fr", `${String(l)} → fr`);
  assert.equal(accountHomePath("vox", l), "/fr/compte/agents");
  assert.equal(accountBillingPath("vox", l), "/fr/compte/facturation");
}
assert.equal(accountBillingPathLocalized("vox", "he"), "/fr/compte/facturation", "vox has no Hebrew");
assert.equal(accountBillingPathLocalized("vox", "en"), "/en/compte/facturation");
console.log("ok: vox paths from VOX_PATHS, fr | en, else fr");

// ── Source guard: no hard-coded /dashboard account link in the builders ──
const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const BUILDERS = [
  "lib/email.ts",
  "lib/order-email.ts",
  "lib/usage-warnings.ts",
  "lib/renewal-reminder.ts",
  "lib/owner-digest-run.ts",
  "lib/owner-digest.ts",
  "lib/payment-base.ts",
  "app/api/dashboard/hyp/callback/route.ts",
];
for (const f of BUILDERS) {
  const c = code(readFileSync(`${ROOT}${f}`, "utf8"))
    // API endpoints are not account pages (e.g. the HYP return URL /api/dashboard/hyp/callback).
    .replace(/\/api\/dashboard\//g, "/api/-/");
  assert.doesNotMatch(c, /["'`/]dashboard(\/billing)?\b/, `${f}: a hard-coded /dashboard link (use lib/site-paths.ts)`);
}
assert.match(code(readFileSync(`${ROOT}lib/site-paths.ts`, "utf8")), /"\/dashboard\/billing"/, "the helper holds the paths");
console.log(`ok: no hard-coded /dashboard account link in the ${BUILDERS.length} builders`);
console.log("ALL SITE PATHS TESTS PASSED");

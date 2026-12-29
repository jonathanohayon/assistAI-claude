// The deletion's confirmation says the paid time still ahead, reception and
// vox, and only then. Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/delete-paid-time.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { paidUntilDay } from "../../app/[locale]/dashboard/settings/paid-until-day";
import { FREE_UNLIMITED_PAID_UNTIL } from "../../lib/free-unlimited";
import { paidTimeLeft } from "../../lib/paid-time-left";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const NOW = new Date("2026-12-29T12:00:00Z");
const AHEAD = new Date("2027-03-14T12:00:00Z");
const left = (subscriptionStatus: string | null, paidUntil: Date | null) => paidTimeLeft({ subscriptionStatus, paidUntil }, NOW);

// ── who sees it ─────────────────────────────────────────────────────────────
for (const status of ["active", "cancelled"]) {
  assert.equal(left(status, AHEAD), AHEAD, `${status}: paid time ahead`);
  assert.equal(left(status, NOW), null, `${status}: ending now is not ahead`);
  assert.equal(left(status, new Date("2026-12-28T12:00:00Z")), null, `${status}: a passed date`);
  assert.equal(left(status, null), null, `${status}: no date`);
}
for (const status of ["trialing", "trial_paused", "expired", null]) assert.equal(left(status, AHEAD), null, `${status}: nothing changes`);
assert.equal(left("active", FREE_UNLIMITED_PAID_UNTIL), null, "a free grant paid nothing");
console.log("  ✓ paid time ahead only; never a trial, an expired account or a free grant");

// ── the approved sentences ──────────────────────────────────────────────────
const FR = "Votre abonnement est payé jusqu'au {date}. Si vous supprimez votre compte maintenant, ce temps sera perdu.";
const EN = "Your subscription is paid until {date}. If you delete your account now, you will lose that time.";
const said = (l: string) => JSON.parse(read(`messages/${l}.json`)).DashboardSettings.deletePaidTime as string;
const vox = (l: string) => JSON.parse(read(`messages/vox/${l}.json`)).Vox.account.settings.delete.paidTime as string;
assert.deepEqual([said("fr"), said("en"), vox("fr"), vox("en")], [FR, EN, FR, EN]);
assert.ok(said("he").includes("{date}"));

// ── reception: the day, in the account's zone and the page's language ───────
const account = { subscriptionStatus: "active", paidUntil: new Date("2027-03-13T23:30:00Z"), timeZone: null };
assert.deepEqual(["fr", "en", "he"].map((l) => paidUntilDay(account, l, NOW)), ["14 mars 2027", "March 14, 2027", "14 במרץ 2027"]);
assert.equal(paidUntilDay({ ...account, timeZone: "America/New_York" }, "en", NOW), "March 13, 2027", "the account's own zone");
assert.equal(paidUntilDay({ ...account, subscriptionStatus: "trialing" }, "fr", NOW), null);
assert.equal(paidUntilDay({ ...account, paidUntil: FREE_UNLIMITED_PAID_UNTIL }, "fr", NOW), null);
assert.equal(paidUntilDay(undefined, "fr", NOW), null);

// ── every page with the block hands it over; the prop is required ───────────
const files = readdirSync(path.join(ROOT, "app"), { recursive: true, encoding: "utf8" }).map((f) => `app/${f}`).concat(readdirSync(path.join(ROOT, "components"), { recursive: true, encoding: "utf8" }).map((f) => `components/${f}`)).filter((f) => f.endsWith(".tsx"));
const uses = files.flatMap((f) => [...read(f).matchAll(/<(?:DeleteAccountSection|DeleteAccountConfirm|AccountSettings|BillingClient)\s(?:[^>]|=>)*?\/>/g)].map((m) => m[0]));
assert.equal(uses.filter((u) => u.startsWith("<DeleteAccountSection")).length, 3, "reception settings, reception billing, vox settings");
for (const u of uses) assert.match(u, /paidUntilDay=\{/, u);
const billing = read("app/[locale]/dashboard/billing/page.tsx");
assert.match(billing, /const paidDay = paidUntilDay\(me, locale, new Date\(\)\);[\s\S]*<BillingClient[\s\S]*?paidUntilDay=\{paidDay\}/);
for (const f of ["app/[locale]/dashboard/settings/delete-account-section.tsx", "app/[locale]/dashboard/billing/client.tsx", "components/vox/DeleteAccountSection.tsx", "components/vox/AccountSettings.tsx"]) assert.doesNotMatch(read(f), /paidUntilDay\?:/, `${f}: required`);
console.log("  ✓ the day; the three screens hand it over");

// ── reception: the open confirmation says it ────────────────────────────────
const section = read("app/[locale]/dashboard/settings/delete-account-section.tsx");
const [closed, open] = section.split("  return (\n    <form");
assert.ok(open && !closed.includes("deletePaidTime"), "inside the confirmation only");
assert.match(open, /\{paidUntilDay \? \(\s*<p id="delete-paid-time"[^>]*>\s*\{t\("deletePaidTime", \{ date: paidUntilDay \}\)\}/);
assert.match(open, /aria-describedby=\{paidUntilDay \? "delete-paid-time" : undefined\}/, "read with the field");
console.log("  ✓ reception: the sentence, in the open confirmation");

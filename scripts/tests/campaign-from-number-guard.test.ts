// Source guard: a campaign's caller id (campaigns.from_number) is written and
// dialled ONLY through lib/campaigns/from-number.ts (ownedFromNumber on create
// and edit, dialCallerId at dial time). Plus the dial-time rule's unit cases
// with fakes (no DB: the ownership query is a swapped dependency).
// The behaviour through the real routes is in campaign-from-number-db.test.ts.

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// No database in this run, ever: the not-owned case's log fails and is caught.
delete process.env.DATABASE_URL;

const ROOT = path.resolve(__dirname, "..", "..");
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const f = path.join(dir, name);
    if (name === "node_modules" || name.startsWith(".")) continue;
    if (statSync(f).isDirectory()) walk(f, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(f);
  }
  return out;
}
const files = [...walk(path.join(ROOT, "app")), ...walk(path.join(ROOT, "lib"))].map((f) => ({ f: rel(f), src: readFileSync(f, "utf8") }));
const src = (f: string) => {
  const hit = files.find((x) => x.f === f);
  assert.ok(hit, `missing ${f}`);
  return hit.src;
};

// 1. Every ORM write of the campaigns table that touches fromNumber goes through ownedFromNumber.
const writers = files.filter((x) => /\.(insert|update)\(campaigns\)/.test(x.src));
assert.ok(writers.length >= 3, "campaign writers found");
for (const w of writers) {
  if (!/fromNumber/.test(w.src)) continue;
  assert.ok(w.src.includes("ownedFromNumber("), `${w.f} writes campaigns with a fromNumber: it must go through ownedFromNumber`);
}
assert.deepEqual(
  writers.filter((w) => /fromNumber/.test(w.src)).map((w) => w.f).sort(),
  ["app/api/dashboard/campaigns/[id]/route.ts", "app/api/dashboard/campaigns/route.ts"],
  "only create and edit write a campaign's fromNumber",
);
assert.match(src("app/api/dashboard/campaigns/route.ts"), /ownedFromNumber\(r\.userId, body\.fromNumber\)/);
assert.match(src("app/api/dashboard/campaigns/[id]/route.ts"), /if \("fromNumber" in plan\.changes\) \{\s*const from = await ownedFromNumber\(r\.userId, plan\.changes\.fromNumber\)/);
// No second ownership rule: the create no longer reads phone_numbers itself.
assert.ok(!/phoneNumbers/.test(src("app/api/dashboard/campaigns/route.ts")), "create: no inline phone_numbers ownership check");
// No raw SQL write of campaigns.from_number anywhere in the app.
for (const x of files) {
  assert.ok(!/(INSERT INTO|UPDATE)\s+campaigns\b[\s\S]{0,400}from_number/i.test(x.src), `${x.f}: raw SQL write of campaigns.from_number`);
}
console.log(`  ok writes: ${writers.length} campaign writers, only create + edit touch fromNumber, both via ownedFromNumber`);

// 2. Dialling: only these files reach the campaign dial modules.
const dialers = files
  .filter((x) => /from "@\/lib\/campaigns\/(dial|dispatch)"/.test(x.src))
  .map((x) => x.f)
  .sort();
assert.deepEqual(dialers, [
  "app/api/cron/campaign-dispatch/route.ts",
  "app/api/dashboard/call-me/route.ts",
  "app/api/dashboard/campaigns/[id]/status/route.ts",
  "app/api/dashboard/campaigns/[id]/test-call/route.ts",
  "lib/campaigns/dispatch.ts",
], "a new importer of the dial modules must be reviewed for the caller id rule");
// The stored value reaches the dial only through dialCallerId.
for (const [f, expr] of [
  ["lib/campaigns/dispatch.ts", "job.fromNumber"],
  ["app/api/dashboard/campaigns/[id]/test-call/route.ts", "campaign.fromNumber"],
] as const) {
  const s = src(f);
  const lines = s.split("\n").filter((l) => l.includes(expr));
  assert.ok(lines.length >= 1, `${f} reads ${expr}`);
  for (const l of lines) assert.ok(l.includes("dialCallerId("), `${f}: ${expr} outside dialCallerId: ${l.trim()}`);
}
assert.match(src("lib/campaigns/dispatch.ts"), /dialCallerId\(\{ userId: job\.campaignUserId,/, "the dispatcher checks against the CAMPAIGN's owner");
assert.match(src("lib/campaigns/claim.ts"), /c\.user_id AS campaign_user_id/, "the claim returns the campaign's owner");
assert.match(src("lib/campaigns/dispatch.ts"), /await d\.dial\(\{\s*phoneNumber: job\.phoneNumber,\s*fromNumber: callerId,/);
// The other dial paths never read a campaign's caller id.
for (const f of ["app/api/dashboard/call-me/route.ts", "app/api/dashboard/campaigns/[id]/status/route.ts", "app/api/cron/campaign-dispatch/route.ts"]) {
  assert.ok(!/campaigns\.fromNumber|campaign\.fromNumber|from_number/.test(src(f)), `${f} must not read a campaign's caller id`);
}
console.log("  ok dials: the stored caller id reaches the dial only through dialCallerId");

// 3. dialCallerId with fakes.
async function units() {
  const F = await import("../../lib/campaigns/from-number");
  const real = { ...F.fromNumberDeps };
  const alerts: Array<{ key: string; dedupMs: number; subject: string; body: string }> = [];
  let checks = 0;
  F.fromNumberDeps.alert = async (a) => {
    alerts.push(a);
    return true;
  };
  const input = { userId: "00000000-0000-4000-8000-0000000000a0", campaignId: "00000000-0000-4000-8000-0000000000c0", fromNumber: "+15550300010" };

  F.fromNumberDeps.isOwned = async () => (checks++, true);
  assert.equal(await F.dialCallerId(input), "+15550300010");
  assert.equal(alerts.length, 0);

  checks = 0;
  assert.equal(await F.dialCallerId({ ...input, fromNumber: "" }), undefined);
  assert.equal(await F.dialCallerId({ ...input, fromNumber: null }), undefined);
  assert.equal(checks, 0, '"" / null: no check, default caller id');

  // logEvent needs a DB: a not-owned number in this no-DB run only proves the
  // dial value and that the failing log never blocks it (caught).
  F.fromNumberDeps.isOwned = async () => false;
  assert.equal(await F.dialCallerId(input), undefined, "not owned → default caller id");
  assert.equal(alerts.length, 1, "one alert");
  assert.equal(alerts[0].key, `campaign_from_number_not_owned:${input.campaignId}`, "keyed per campaign");
  assert.equal(alerts[0].dedupMs, 24 * 3600_000, "deduplicated per day");
  assert.ok(!alerts[0].body.includes(input.fromNumber) && !alerts[0].subject.includes(input.fromNumber), "no number in the alert");

  F.fromNumberDeps.isOwned = async () => {
    throw new Error("mock failure");
  };
  assert.equal(await F.dialCallerId(input), undefined, "fail-open: default caller id, never the unchecked one");

  F.fromNumberDeps.isOwned = async () => (checks++, false);
  checks = 0;
  assert.deepEqual(await F.ownedFromNumber(input.userId, "+15550399999"), { ok: false });
  assert.deepEqual(await F.ownedFromNumber(input.userId, "   "), { ok: true, fromNumber: "" });
  assert.deepEqual(await F.ownedFromNumber(input.userId, 42), { ok: true, fromNumber: "" });
  assert.equal(checks, 1, "one check for a number, none for empty");
  F.fromNumberDeps.isOwned = async (_u, n) => n === "+15550300010";
  assert.deepEqual(await F.ownedFromNumber(input.userId, " +15550300010 "), { ok: true, fromNumber: "+15550300010" });

  const res = F.fromNumberNotOwnedResponse();
  assert.equal(res.status, 400);
  assert.equal(await res.text(), '{"error":"from_number_not_owned"}');

  Object.assign(F.fromNumberDeps, real);
  console.log("  ok dialCallerId / ownedFromNumber with fakes: owned, empty, not owned, fail-open");
}
units().then(
  () => console.log("campaign-from-number-guard: all passed"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

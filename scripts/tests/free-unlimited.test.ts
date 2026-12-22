// Free unlimited access (lib/free-unlimited.ts): ONE predicate for the admin route's write, the admin page's read and
// the connector rules. A paid account never matches; vox only for the numbers; no second copy of the rule in the code.
// Run with:  npx tsx scripts/tests/free-unlimited.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { canAddConnector, maxConnectors } from "../../lib/connectors/entitlement";
import { numberCostKind } from "../../lib/connectors/number-cost";
import { numberEntitlementRefusal } from "../../lib/connectors/number-entitlement";
import { FREE_UNLIMITED_PAID_UNTIL, isFreeUnlimited, voxFreeUnlimited } from "../../lib/free-unlimited";

const active = (paidUntil: Date | null) => ({ subscriptionStatus: "active", paidUntil });
assert.equal(isFreeUnlimited(active(FREE_UNLIMITED_PAID_UNTIL)), true, "what the route writes is what every reader matches");
const NOW = Date.now();
for (const [what, a] of [
  ["a monthly payment", active(new Date(NOW + 31 * 86_400_000))],
  ["an annual payment", active(new Date(NOW + 366 * 86_400_000))],
  ["ten years paid ahead", active(new Date(NOW + 3660 * 86_400_000))],
  ["the last instant before the threshold", active(new Date("2089-12-31T23:59:59.999Z"))],
  ["no paid period", active(null)],
  ...["expired", "trialing", "trial_paused", "canceled"].map((s) => [`status ${s}`, { subscriptionStatus: s, paidUntil: FREE_UNLIMITED_PAID_UNTIL }] as const),
] as const) assert.equal(isFreeUnlimited(a), false, `${what}: not a grant`);
const granted = active(FREE_UNLIMITED_PAID_UNTIL);
assert.deepEqual(["vox", "reception", "leads"].map((site) => voxFreeUnlimited({ ...granted, site })), [true, false, false], "vox only");
console.log("ok: the predicate");

const limits = { trial: 2, paid: 5 };
const env = {};
const acc = { subscriptionStatus: "active", role: "user" };
for (let n = 0; n <= 6; n++) {
  assert.deepEqual(canAddConnector({ ...acc, freeUnlimited: true }, n, limits, env), n < 5 ? { ok: true } : { ok: false, reason: "max_reached" }, `granted, ${n} agents`);
  const want = n === 0 ? { ok: true } : n < 5 ? { ok: false, reason: "orders_closed" } : { ok: false, reason: "max_reached" };
  assert.deepEqual(canAddConnector(acc, n, limits, env), want, `paid, ${n} agents: as before`);
  assert.deepEqual(canAddConnector({ ...acc, freeUnlimited: false }, n, limits, env), want, `not granted = omitted, ${n}`);
}
assert.equal(maxConnectors({ ...acc, freeUnlimited: true }, { trial: 2, paid: 50 }), 10, "the hard maximum still holds");
const num = { ...acc, trialEndsAt: null, products: { base: "connect", addons: [] } };
for (let held = 0; held <= 6; held++) {
  assert.equal(numberEntitlementRefusal({ ...num, freeUnlimitedMax: 5 }, { lifetime: 40, held }), held < 5 ? null : "number_entitlement_plan_full", `granted, ${held} held`);
  assert.equal(numberEntitlementRefusal(num, { lifetime: held, held }), held < 1 ? null : "number_entitlement_plan_full", `paid, ${held} held: as before`);
}
assert.equal(numberCostKind({ ...num, freeUnlimitedMax: 5 }, { lifetime: 1, held: 1 }), "plan");
console.log("ok: agents and numbers up to the paid limit; a paid account unchanged");

const ROOT = path.resolve(__dirname, "..", "..");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const copies: string[] = [];
for (const dir of ["app", "lib", "components"]) {
  for (const e of readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
    if (!e.isFile() || !/\.tsx?$/.test(e.name)) continue;
    const f = path.join(e.parentPath, e.name);
    const rel = path.relative(ROOT, f);
    if (rel !== "lib/free-unlimited.ts" && /\b2090\b|2099-12-31/.test(strip(readFileSync(f, "utf8")))) copies.push(rel);
  }
}
assert.deepEqual(copies, [], "the far date and its threshold live in lib/free-unlimited.ts only");
assert.match(strip(readFileSync(path.join(ROOT, "lib/free-unlimited.ts"), "utf8")), /2099-12-31/, "presence: the scan can see it");
console.log("ALL FREE-UNLIMITED TESTS PASSED");

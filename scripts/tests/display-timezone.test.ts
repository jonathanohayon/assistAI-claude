// F4: the account's display time zone, the pure rule (lib/display-timezone.ts)
// + the guard that billing period code never reads it (#527: billing period
// boundaries stay UTC). The DB paths (sign-up, PATCH / GET) are in
// scripts/tests/display-timezone-db.test.ts.
// Run with:  npx tsx scripts/tests/display-timezone.test.ts
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { accountTimeZone, timeZoneField } from "../../lib/account-timezone";
import { zonedToUTCISO } from "../../lib/tz";
import {
  displayTimeZone,
  parseTimeZoneSettingsBody,
  SITE_DEFAULT_TIME_ZONE,
  signupTimeZoneValue,
} from "../../lib/display-timezone";

// ── displayTimeZone ──────────────────────────────────────────────────────
assert.deepEqual(SITE_DEFAULT_TIME_ZONE, { reception: "Asia/Jerusalem", vox: "Europe/Paris", leads: "Asia/Jerusalem" });
assert.equal(displayTimeZone({ timeZone: "Asia/Jerusalem", site: "vox" }), "Asia/Jerusalem");
assert.equal(displayTimeZone({ timeZone: "America/New_York", site: "vox" }), "America/New_York");
assert.equal(displayTimeZone({ timeZone: "America/New_York", site: "reception" }), "America/New_York");
assert.equal(displayTimeZone({ timeZone: "europe/london", site: "vox" }), "Europe/London", "the canonical spelling");
assert.equal(displayTimeZone({ timeZone: null, site: "vox" }), "Europe/Paris");
assert.equal(displayTimeZone({ timeZone: undefined, site: "vox" }), "Europe/Paris");
assert.equal(displayTimeZone({ timeZone: null, site: "reception" }), "Asia/Jerusalem");
assert.equal(displayTimeZone({ timeZone: null, site: "leads" }), "Asia/Jerusalem");
for (const bad of ["", "Mars/Base", "+01:00", "-05:00", "UTC+1", "x".repeat(65), "Europe/../Paris"]) {
  assert.equal(displayTimeZone({ timeZone: bad, site: "vox" }), "Europe/Paris", `vox, invalid ${JSON.stringify(bad)}`);
  assert.equal(displayTimeZone({ timeZone: bad, site: "reception" }), "Asia/Jerusalem", `reception, invalid ${JSON.stringify(bad)}`);
}
// Never throws, even on a shape the types forbid.
assert.equal(displayTimeZone({ timeZone: 42 as unknown as string, site: "vox" }), "Europe/Paris");
assert.equal(displayTimeZone({ timeZone: null, site: "mars" as unknown as "vox" }), "Asia/Jerusalem");
assert.equal(displayTimeZone(null as unknown as { timeZone: null; site: "vox" }), "Asia/Jerusalem");
console.log("ok displayTimeZone: a valid stored zone (canonical), else the site default (vox Paris, reception / leads Jerusalem); offsets refused; never throws");

// ── The call path uses a VOX account's stored zone too ───────────────────
{
  const alerts: string[] = [];
  const alert = async (a: { key: string }) => void alerts.push(a.key);
  for (const tz of ["America/New_York", "Europe/Paris", "Asia/Tokyo"]) {
    const user = { id: "u-vox", timeZone: tz, site: "vox" as const };
    assert.equal(accountTimeZone(user, alert), tz);
    assert.deepEqual(timeZoneField(user, alert), { timeZone: tz });
    assert.equal(displayTimeZone(user), tz, "the call and the pages say the same zone");
  }
  // An account in Israel, or with no zone: the exact payload of before, no key.
  for (const tz of ["Asia/Jerusalem", null, undefined, ""]) {
    assert.equal(accountTimeZone({ id: "u-vox", timeZone: tz, site: "vox" }, alert), "Asia/Jerusalem");
    assert.deepEqual(timeZoneField({ id: "u-vox", timeZone: tz, site: "vox" }, alert), {}, `vox ${tz}: no key`);
  }
  assert.deepEqual(alerts, []);
  // Unreadable: Israel's zone (no key) and one alert, never a failed call.
  assert.deepEqual(timeZoneField({ id: "u-vox", timeZone: "Mars/Base", site: "vox" }, alert), {});
  assert.deepEqual(alerts, ["time_zone_invalid:u-vox"]);
  // Reception / leads / no site: G2 unchanged.
  for (const site of ["reception", "leads", null]) {
    assert.equal(accountTimeZone({ id: "u", timeZone: "Europe/Paris", site }), "Europe/Paris", String(site));
    assert.deepEqual(timeZoneField({ id: "u", timeZone: "Europe/Paris", site }), { timeZone: "Europe/Paris" }, String(site));
    assert.deepEqual(timeZoneField({ id: "u", timeZone: null, site }), {}, String(site));
  }
  console.log("ok call path: a vox zone is served; vox Israel / none → no key; reception / leads unchanged");
}

// ── 09:00 on both sides of each 2027 clock change (three different dates) ─
for (const [zone, date, utcHour] of [
  ["America/New_York", "2027-03-13", 14], ["America/New_York", "2027-03-14", 13], // US: 14 March
  ["Asia/Jerusalem", "2027-03-25", 7], ["Asia/Jerusalem", "2027-03-26", 6], // Israel: Friday 26 March
  ["Europe/Paris", "2027-03-27", 8], ["Europe/Paris", "2027-03-28", 7], // France: 28 March
  ["Asia/Jerusalem", "2027-10-30", 6], ["Asia/Jerusalem", "2027-10-31", 7],
  ["Europe/Paris", "2027-10-30", 7], ["Europe/Paris", "2027-10-31", 8],
  ["America/New_York", "2027-11-06", 13], ["America/New_York", "2027-11-07", 14],
] as const) {
  const tz = accountTimeZone({ id: "u-vox", timeZone: zone, site: "vox" });
  assert.equal(zonedToUTCISO(date, "09:00:00", tz), `${date}T${String(utcHour).padStart(2, "0")}:00:00.000Z`, `${zone} ${date}`);
}
console.log("ok 09:00 in New York, Jerusalem and Paris is right on both sides of each clock change");

// ── signupTimeZoneValue: vox (canonical | NULL), leads one zone, reception nothing ─
assert.equal(signupTimeZoneValue("vox", "America/New_York"), "America/New_York");
assert.equal(signupTimeZoneValue("vox", "asia/jerusalem"), "Asia/Jerusalem");
for (const bad of [undefined, null, "", "Mars/Base", "+01:00", 7, {}, ["Europe/Paris"]]) {
  assert.equal(signupTimeZoneValue("vox", bad), null, `vox ${JSON.stringify(bad)} → NULL`);
}
for (const v of ["America/New_York", undefined, null, "", "Asia/Jerusalem", "Mars/Base", 7, {}]) {
  assert.equal(signupTimeZoneValue("leads", v), "Europe/Paris", `leads ${JSON.stringify(v)} → Europe/Paris`);
  assert.equal(signupTimeZoneValue("reception", v), undefined, `reception ${JSON.stringify(v)}: nothing stored`);
}
console.log("ok signupTimeZoneValue: vox → canonical or NULL (never a refusal); leads → Europe/Paris whatever is sent; reception → nothing");

// ── parseTimeZoneSettingsBody ────────────────────────────────────────────
assert.deepEqual(parseTimeZoneSettingsBody({ timeZone: "America/New_York" }), { ok: true, value: "America/New_York" });
assert.deepEqual(parseTimeZoneSettingsBody({ timeZone: "europe/paris" }), { ok: true, value: "Europe/Paris" });
assert.deepEqual(parseTimeZoneSettingsBody({ timeZone: null }), { ok: true, value: null });
for (const bad of [null, undefined, "Europe/Paris", [], {}, { tz: "Europe/Paris" }, { timeZone: "" }, { timeZone: "+01:00" }, { timeZone: "Mars/Base" }, { timeZone: 1 }]) {
  assert.deepEqual(parseTimeZoneSettingsBody(bad), { ok: false, error: "invalid_time_zone" }, JSON.stringify(bad));
}
console.log("ok PATCH body: { timeZone: IANA | null } required; anything else invalid_time_zone");

// ── Billing period code never reaches the display zone (#527: UTC) ───────
// Transitive walk of the static imports (@/… and relative) from every
// billing-period module; the display-zone modules must never be reached.
const ROOT = new URL("../../", import.meta.url).pathname;
const FORBIDDEN = new Set(["lib/display-timezone.ts", "lib/display-timezone-load.ts"]);
const ENTRIES = [
  "lib/monthly-periods.ts",
  "lib/billing-activation.ts",
  "lib/billing-pricing.ts",
  "lib/products-usage.ts",
  "lib/usage-by-product.ts",
  "lib/product-trials.ts",
  "lib/renewal-reminder.ts",
  "lib/trial.ts",
  ...readdirSync(join(ROOT, "lib/billing")).filter((f) => f.endsWith(".ts")).map((f) => `lib/billing/${f}`),
];
function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(ROOT, spec.slice(2));
  else if (spec.startsWith(".")) base = join(dirname(join(ROOT, from)), spec);
  else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
    if (existsSync(c) && statSync(c).isFile()) return relative(ROOT, c);
  }
  return null;
}
const seen = new Set<string>();
const stack = ENTRIES.filter((f) => existsSync(join(ROOT, f)));
assert.ok(stack.length >= 8, "the billing entry modules exist");
while (stack.length) {
  const f = stack.pop()!;
  if (seen.has(f)) continue;
  seen.add(f);
  assert.ok(!FORBIDDEN.has(f), `billing period code reaches ${f}`);
  const src = readFileSync(join(ROOT, f), "utf8");
  for (const m of src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)) {
    const r = resolveImport(f, m[1]);
    if (r && !seen.has(r)) stack.push(r);
  }
}
// The walker does find what it looks for (a module that imports it IS caught).
assert.ok(resolveImport("lib/account-timezone.ts", "@/lib/display-timezone") === "lib/display-timezone.ts");
console.log(`ok billing period code (${ENTRIES.length} entries, ${seen.size} modules transitively) never imports the display zone`);

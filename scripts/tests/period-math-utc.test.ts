// Period math (addPeriod / subtractPeriod / monthlySubPeriods) is on the UTC
// calendar, whatever the server's zone:
//   1. BEHAVIOUR (the proof): the file re-spawns itself under
//      TZ=Asia/Jerusalem and TZ=UTC (each child proves its zone took effect),
//      and each child computes, around both 2026 DST changes (Israel 27 Mar
//      and 25 Oct, Europe 29 Mar and 25 Oct) and month ends:
//        - sub(add(x)) === x for annual and monthly, at every instant tested;
//        - add / sub / the monthly split, serialised as ISO strings.
//      The parent requires the two children's outputs to be byte-identical.
//      The month overflow stays the JS one (Jan 31 + 1 month = Mar 3).
//   2. SOURCE GUARD (the tripwire): no local-zone setter (setFullYear,
//      setMonth, setDate, setHours, ...) in the billing / subscription date
//      arithmetic files. The behaviour test above is what proves it; this
//      only catches a regression early with a precise message.
// Mock data only. Run with:  npx tsx scripts/tests/period-math-utc.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const ROOT = join(dirname(SELF), "..", "..");
const ZONES = ["Asia/Jerusalem", "UTC"] as const;
// Offset (minutes, getTimezoneOffset) on 2026-07-01: proves TZ took effect.
const SUMMER_OFFSET: Record<string, number> = { "Asia/Jerusalem": -180, UTC: 0 };

// The instants around which the period math is checked: both 2026 DST changes
// in Israel and Europe (each side of the change, hourly), month ends, the
// instant that made products-usage-db red, and a leap day.
function instants(): Date[] {
  const out: Date[] = [];
  const around = (iso: string) => {
    const t = Date.parse(iso);
    for (let h = -26; h <= 26; h++) out.push(new Date(t + h * 3600_000 + 11 * 60_000 + 39_000));
  };
  around("2026-03-27T00:00:00Z"); // Israel spring forward (Fri 27 Mar, 02:00 local)
  around("2026-03-29T01:00:00Z"); // Europe spring forward
  around("2026-10-24T23:00:00Z"); // Israel fall back (Sun 25 Oct, 02:00 local)
  around("2026-10-25T01:00:00Z"); // Europe fall back
  for (const iso of [
    "2026-01-31T10:30:00Z",
    "2026-01-31T23:30:00Z",
    "2026-03-31T22:30:00Z",
    "2026-05-31T21:00:00Z",
    "2026-08-31T23:59:59Z",
    "2026-12-31T22:00:00Z",
    "2028-02-29T12:00:00Z",
    "2026-10-24T23:11:39Z",
  ]) out.push(new Date(iso));
  return out;
}

async function child(): Promise<void> {
  const tz = process.env.TZ ?? "";
  assert.equal(new Date(Date.UTC(2026, 6, 1)).getTimezoneOffset(), SUMMER_OFFSET[tz], `TZ=${tz} took effect`);
  const { addPeriod } = await import("../../lib/billing-activation");
  const { subtractPeriod } = await import("../../lib/subscription");
  const { monthlySubPeriods } = await import("../../lib/monthly-periods");

  const rows: string[] = [];
  for (const x of instants()) {
    for (const p of ["annual", "monthly"] as const) {
      const a = addPeriod(x, p);
      const s = subtractPeriod(a, p);
      rows.push(`${x.toISOString()} ${p} +${a.toISOString()} -${subtractPeriod(x, p).toISOString()}`);
      // The round trip is an identity unless the JS month overflow clipped the
      // day (Jan 31 + 1 month = Mar 3; Feb 29 + 1 year = Mar 1): then it lands
      // on the overflowed day, at the same UTC time of day.
      const dayClipped = a.getUTCDate() !== x.getUTCDate();
      if (!dayClipped) assert.equal(s.toISOString(), x.toISOString(), `TZ=${tz} ${p}: sub(add(${x.toISOString()}))`);
      else assert.equal(s.toISOString().slice(10), x.toISOString().slice(10), `TZ=${tz} ${p}: clipped day keeps the UTC time`);
      // Never an hour lost or gained: add keeps the UTC time of day.
      assert.equal(a.toISOString().slice(10), x.toISOString().slice(10), `TZ=${tz} ${p}: add keeps the UTC time of day`);
    }
  }
  // The incident: a paid year ending 2027-10-24T23:11:39Z starts 2026-10-24T23:11:39Z.
  assert.equal(subtractPeriod(new Date("2027-10-24T23:11:39Z"), "annual").toISOString(), "2026-10-24T23:11:39.000Z", `TZ=${tz}: the paid year that was red`);
  // Month overflow, unchanged from the local-setter version under TZ=UTC.
  assert.equal(addPeriod(new Date("2027-01-31T10:30:00Z"), "monthly").toISOString(), "2027-03-03T10:30:00.000Z", `TZ=${tz}: Jan 31 + 1 month`);
  assert.equal(addPeriod(new Date("2028-01-31T10:30:00Z"), "monthly").toISOString(), "2028-03-02T10:30:00.000Z", `TZ=${tz}: Jan 31 + 1 month, leap year`);
  assert.equal(addPeriod(new Date("2028-02-29T10:30:00Z"), "annual").toISOString(), "2029-03-01T10:30:00.000Z", `TZ=${tz}: Feb 29 + 1 year`);
  assert.equal(subtractPeriod(new Date("2026-03-31T10:30:00Z"), "monthly").toISOString(), "2026-03-03T10:30:00.000Z", `TZ=${tz}: Mar 31 - 1 month`);
  // The monthly split of a paid year crossing both DST changes.
  for (const start of ["2026-03-26T23:30:00Z", "2026-10-24T23:11:39Z", "2026-01-31T22:30:00Z"]) {
    const s = new Date(start);
    const subs = monthlySubPeriods(s, addPeriod(s, "annual"));
    assert.equal(subs.length, 12, `TZ=${tz} ${start}: twelve months`);
    for (const p of subs) assert.equal(p.start.toISOString().slice(10), s.toISOString().slice(10), `TZ=${tz} ${start}: month starts keep the UTC time`);
    rows.push(`split ${start} ${subs.map((p) => p.start.toISOString()).join(",")}`);
  }
  process.stdout.write(JSON.stringify(rows));
}

function sourceGuard(): void {
  // Every file doing billing / subscription period arithmetic.
  const files = [
    ...readdirSync(join(ROOT, "lib")).filter((f) => /^(billing|subscription).*\.ts$/.test(f)).map((f) => `lib/${f}`),
    ...readdirSync(join(ROOT, "lib", "billing")).filter((f) => f.endsWith(".ts")).map((f) => `lib/billing/${f}`),
    "lib/monthly-periods.ts",
    "lib/order-lines.ts",
  ];
  assert.ok(files.includes("lib/billing-activation.ts") && files.includes("lib/subscription.ts"), "the guard sees the period files");
  const LOCAL_SETTER = /\.set(FullYear|Month|Date|Hours|Minutes|Seconds|Milliseconds)\s*\(/;
  for (const f of files) {
    readFileSync(join(ROOT, f), "utf8").split("\n").forEach((line, i) => {
      assert.ok(!LOCAL_SETTER.test(line), `${f}:${i + 1} uses a local-zone setter (use the setUTC* one): ${line.trim()}`);
    });
  }
  console.log(`ok: no local-zone setter in ${files.length} billing / subscription files`);
}

if (process.env.PERIOD_MATH_TZ_CHILD) {
  child().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else {
  sourceGuard();
  const outputs = ZONES.map((tz) => {
    const r = spawnSync("tsx", [SELF], { encoding: "utf8", env: { ...process.env, TZ: tz, PERIOD_MATH_TZ_CHILD: "1" } });
    if (r.error) throw r.error;
    assert.equal(r.status, 0, `TZ=${tz} child failed:\n${r.stderr}`);
    const rows = JSON.parse(r.stdout) as string[];
    console.log(`ok [TZ=${tz}]: ${rows.length} rows, sub(add(x)) = x across both DST changes and month ends`);
    return r.stdout;
  });
  assert.equal(outputs[0], outputs[1], "the period math is byte-identical under Asia/Jerusalem and UTC");
  console.log(`ALL PERIOD MATH UTC TESTS PASSED (${ZONES.join(", ")}: byte-identical)`);
}

// G2: the account's time zone, the pure parts.
//   - the resolver accountTimeZone (NULL / undefined / "" → Asia/Jerusalem, a
//     valid name → that name, an invalid stored value → Asia/Jerusalem + ONE
//     alert per account per day, a throwing alert sink never fails it);
//   - the session-config field (ABSENT when NULL: the payload bytes unchanged);
//   - the admin write parser, from the RAW body (absent ≠ empty);
//   - a tenant's account save carrying `timeZone` never writes it;
//   - the calendar slot maths in a non-Jerusalem zone (Europe/Paris: a 10:00
//     slot is 10:00 in Paris; both DST switches of 2026), and the identity
//     zonedToUTCISO(…, Asia/Jerusalem) === jerusalemToUTCISO(…) that makes a
//     NULL account byte-identical.
// No DB, no network, no clock.
// Run with:  npx tsx scripts/tests/account-timezone.test.ts

import assert from "node:assert/strict";

import { accountUpdateSet, parseAccountBody } from "@/lib/account-settings";
import {
  DEFAULT_TIME_ZONE,
  accountTimeZone,
  canonicalTimeZone,
  isValidTimeZone,
  parseTimeZoneWrite,
  timeZoneField,
  timeZoneInvalidAlertKey,
  type TimeZoneAlert,
} from "@/lib/account-timezone";
import { checkHours, type CalendarPlace } from "@/lib/booking-hours";
import { freeSlotsFromBusy, freeSlotsInWindow } from "@/lib/calendar-conflict";
import { JERUSALEM_TZ, jerusalemToUTCISO, zonedToUTCISO, zonedToday } from "@/lib/tz";

let passed = 0;
function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`ok  ${name}`);
    });
}

const U = "00000000-0000-4000-8000-0000000000a1";
const recorder = () => {
  const sent: Array<Parameters<TimeZoneAlert>[0]> = [];
  const alert: TimeZoneAlert = async (a) => {
    sent.push(a);
  };
  return { sent, alert };
};
const settle = () => new Promise((r) => setTimeout(r, 0));
const utc = (iso: string) => new Date(iso).getTime();

async function main() {
  await test("the default zone is Asia/Jerusalem", () => {
    assert.equal(DEFAULT_TIME_ZONE, "Asia/Jerusalem");
    assert.equal(DEFAULT_TIME_ZONE, JERUSALEM_TZ);
  });

  await test("resolver: NULL / undefined / '' → Asia/Jerusalem, no alert", async () => {
    const { sent, alert } = recorder();
    for (const timeZone of [null, undefined, ""]) {
      assert.equal(accountTimeZone({ id: U, site: "reception", timeZone }, alert), "Asia/Jerusalem");
    }
    assert.equal(accountTimeZone({ id: U, site: "reception" }, alert), "Asia/Jerusalem");
    await settle();
    assert.equal(sent.length, 0);
  });

  await test("resolver: a valid stored name → that name, no alert", async () => {
    const { sent, alert } = recorder();
    for (const z of ["Europe/Paris", "America/New_York", "UTC", "Asia/Tokyo", "Asia/Jerusalem"]) {
      assert.equal(accountTimeZone({ id: U, site: "reception", timeZone: z }, alert), z);
    }
    await settle();
    assert.equal(sent.length, 0);
  });

  await test("resolver: an invalid stored value → Asia/Jerusalem + one alert per account per day", async () => {
    for (const bad of ["Mars/Olympus", "+01:00", "Europe/Paris ", "not a zone", "x".repeat(80)]) {
      const { sent, alert } = recorder();
      assert.equal(accountTimeZone({ id: U, site: "reception", timeZone: bad }, alert), "Asia/Jerusalem", bad);
      await settle();
      assert.equal(sent.length, 1, bad);
      assert.equal(sent[0].key, timeZoneInvalidAlertKey(U));
      assert.equal(sent[0].key, `time_zone_invalid:${U}`);
      assert.equal(sent[0].dedupMs, 24 * 60 * 60 * 1000);
      assert.equal(sent[0].severity, "warning");
      assert.ok(!sent[0].body.includes(bad.trim() || "§"), "the stored value is not echoed");
    }
  });

  await test("resolver: a throwing alert sink (sync or async) never fails it", async () => {
    const sync: TimeZoneAlert = () => {
      throw new Error("sink down");
    };
    const rejecting: TimeZoneAlert = async () => {
      throw new Error("sink down");
    };
    assert.equal(accountTimeZone({ id: U, site: "reception", timeZone: "Mars/Olympus" }, sync), "Asia/Jerusalem");
    assert.equal(accountTimeZone({ id: U, site: "reception", timeZone: "Mars/Olympus" }, rejecting), "Asia/Jerusalem");
    assert.equal(accountTimeZone({ id: U, site: "reception", timeZone: "Mars/Olympus" }), "Asia/Jerusalem", "no sink");
    await settle();
  });

  await test("session-config field: ABSENT when NULL (bytes unchanged), the zone when set", async () => {
    const payload = { instructions: "x", updatedAt: "*" };
    for (const timeZone of [null, undefined, ""]) {
      const field = timeZoneField({ id: U, site: "reception", timeZone });
      assert.deepEqual(field, {});
      assert.ok(!("timeZone" in field));
      assert.equal(JSON.stringify({ instructions: "x", ...field, updatedAt: "*" }), JSON.stringify(payload));
    }
    assert.deepEqual(timeZoneField({ id: U, site: "reception", timeZone: "Europe/Paris" }), { timeZone: "Europe/Paris" });
    const { sent, alert } = recorder();
    assert.deepEqual(timeZoneField({ id: U, site: "reception", timeZone: "Mars/Olympus" }, alert), { timeZone: "Asia/Jerusalem" });
    await settle();
    assert.equal(sent.length, 1);
  });

  await test("validation: IANA names only (Intl + the IANA shape), canonical spelling", () => {
    assert.equal(canonicalTimeZone("europe/paris"), "Europe/Paris");
    assert.equal(canonicalTimeZone("Europe/Paris"), "Europe/Paris");
    assert.equal(canonicalTimeZone("Etc/GMT+3"), "Etc/GMT+3");
    for (const bad of ["+01:00", "-05:00", "Mars/Olympus", "", " Europe/Paris", "Europe/Paris\n", 3, null, {}]) {
      assert.equal(isValidTimeZone(bad), false, String(bad));
    }
  });

  await test("admin write: absent keeps, '' / null clears, a name is stored canonical, junk → 400 naming the field", () => {
    assert.deepEqual(parseTimeZoneWrite({}), { kind: "absent" });
    assert.deepEqual(parseTimeZoneWrite({ plan: "global" }), { kind: "absent" }, "other fields only: the zone kept");
    assert.deepEqual(parseTimeZoneWrite(null), { kind: "absent" });
    assert.deepEqual(parseTimeZoneWrite({ timeZone: null }), { kind: "set", value: null });
    assert.deepEqual(parseTimeZoneWrite({ timeZone: "" }), { kind: "set", value: null });
    assert.deepEqual(parseTimeZoneWrite({ timeZone: "Europe/Paris" }), { kind: "set", value: "Europe/Paris" });
    assert.deepEqual(parseTimeZoneWrite({ timeZone: "europe/paris" }), { kind: "set", value: "Europe/Paris" });
    for (const bad of ["Mars/Olympus", "+01:00", 7, true, { z: 1 }, " "]) {
      const w = parseTimeZoneWrite({ timeZone: bad });
      assert.equal(w.kind, "invalid", String(bad));
      assert.match((w as { error: string }).error, /^timeZone:/);
    }
  });

  await test("tenant: an account save carrying timeZone never writes it (not tenant-editable yet)", () => {
    const parsed = parseAccountBody({ developerMode: true, timeZone: "Europe/Paris" });
    assert.ok(parsed.ok);
    const set = accountUpdateSet(parsed.value);
    assert.deepEqual(set, { developerMode: true });
    assert.ok(!("timeZone" in set));
    // timeZone alone is not an account setting: today's error, nothing written.
    assert.deepEqual(parseAccountBody({ timeZone: "Europe/Paris" }), { ok: false, error: "invalid_developer_mode" });
  });

  await test("identity: zonedToUTCISO(…, Asia/Jerusalem) === jerusalemToUTCISO(…) (a NULL account is byte-identical)", () => {
    let n = 0;
    for (let d = 0; d < 366; d++) {
      const day = new Date(Date.UTC(2026, 0, 1 + d)).toISOString().slice(0, 10);
      for (const t of ["00:00:00", "01:30:00", "02:00:00", "02:30:00", "08:00:00", "09:00:00", "10:30:00", "17:30:00", "20:00:00", "23:59:59"]) {
        assert.equal(zonedToUTCISO(day, t, JERUSALEM_TZ), jerusalemToUTCISO(day, t), `${day} ${t}`);
        n++;
      }
    }
    assert.equal(n, 3660);
  });

  await test("Europe/Paris: a 10:00 slot is 10:00 in Paris, across both 2026 DST switches", () => {
    // Winter (UTC+1), the summer switch (Sun 29 March 02:00 → 03:00, UTC+2),
    // the winter switch (Sun 25 October 03:00 → 02:00, UTC+1).
    const cases: Array<[string, string]> = [
      ["2026-01-15", "2026-01-15T09:00:00.000Z"],
      ["2026-03-28", "2026-03-28T09:00:00.000Z"],
      ["2026-03-29", "2026-03-29T08:00:00.000Z"],
      ["2026-07-01", "2026-07-01T08:00:00.000Z"],
      ["2026-10-24", "2026-10-24T08:00:00.000Z"],
      ["2026-10-25", "2026-10-25T09:00:00.000Z"],
    ];
    for (const [day, want] of cases) assert.equal(zonedToUTCISO(day, "10:00:00", "Europe/Paris"), want, day);
    // Jerusalem switched on Fri 27 March: on 28 March the two zones are 2 h apart, on 29 March 1 h.
    assert.equal(jerusalemToUTCISO("2026-03-28", "10:00:00"), "2026-03-28T07:00:00.000Z");
    assert.equal(jerusalemToUTCISO("2026-03-29", "10:00:00"), "2026-03-29T07:00:00.000Z");
  });

  await test("Europe/Paris: the 09:00-18:00 slots are Paris wall clock (busy = 10:00-10:30 Paris)", () => {
    const now = utc("2026-01-01T00:00:00Z");
    for (const [day, busyStart] of [
      ["2026-01-15", "2026-01-15T09:00:00Z"],
      ["2026-03-29", "2026-03-29T08:00:00Z"],
      ["2026-10-25", "2026-10-25T09:00:00Z"],
    ] as const) {
      const busy = [{ s: utc(busyStart), e: utc(busyStart) + 30 * 60_000 }];
      const paris = freeSlotsFromBusy(day, 30, busy, now, "Europe/Paris");
      assert.equal(paris[0], "09:00", day);
      assert.ok(!paris.includes("10:00"), `${day}: 10:00 Paris is busy`);
      assert.ok(paris.includes("10:30"), day);
      assert.equal(paris[paris.length - 1], "17:30", day);
      assert.equal(paris.length, 17, day);
      // The same busy instant in Jerusalem is NOT 10:00 (the default path is unchanged).
      const jlm = freeSlotsFromBusy(day, 30, busy, now);
      assert.ok(jlm.includes("10:00"), `${day}: 10:00 Jerusalem is free`);
      assert.deepEqual(jlm, freeSlotsFromBusy(day, 30, busy, now, JERUSALEM_TZ), "the default argument is Asia/Jerusalem");
    }
  });

  await test("Europe/Paris: the 'too soon' buffer is judged in Paris", () => {
    // 2026-01-15 09:00 Paris = 08:00Z: the buffer hides 09:00 and 09:30, 10:00 is the first.
    const slots = freeSlotsFromBusy("2026-01-15", 30, [], utc("2026-01-15T08:00:00Z"), "Europe/Paris");
    assert.equal(slots[0], "10:00");
    // In Jerusalem the same instant is 10:00 → first slot 11:00.
    assert.equal(freeSlotsFromBusy("2026-01-15", 30, [], utc("2026-01-15T08:00:00Z"))[0], "11:00");
  });

  await test("Europe/Paris: a place's window is Paris wall clock; today (closed_day next dates) is Paris's", () => {
    const busy = [{ s: utc("2026-03-29T08:00:00Z"), e: utc("2026-03-29T08:30:00Z") }];
    const slots = freeSlotsInWindow("2026-03-29", 30, busy, utc("2026-01-01T00:00:00Z"), { open: "09:00", close: "12:00", tz: "Europe/Paris" });
    assert.deepEqual(slots, ["09:00", "09:30", "10:30", "11:00", "11:30"]);
    // 2026-11-30 22:30Z = 23:30 on 30 November in Paris, 00:30 on 1 December in Jerusalem.
    assert.equal(zonedToday("Europe/Paris", utc("2026-11-30T22:30:00Z")), "2026-11-30");
    assert.equal(zonedToday(JERUSALEM_TZ, utc("2026-11-30T22:30:00Z")), "2026-12-01");
    const day = (open: boolean) => ({ open, openTime: "09:00", closeTime: "17:00" });
    const place: CalendarPlace = {
      id: "p1",
      name: "Mock",
      hours: { mon: day(true), tue: day(true), wed: day(true), thu: day(true), fri: day(true), sat: day(false), sun: day(false) },
    };
    // Sunday 29 November closed; the next open dates start from today in the zone.
    const today = zonedToday("Europe/Paris", utc("2026-11-30T22:30:00Z"));
    assert.deepEqual(checkHours(place, "2026-11-29", null, 30, { today, horizonDays: 30 }), {
      code: "closed_day",
      date: "2026-11-29",
      nextDates: ["2026-11-30", "2026-12-01", "2026-12-02"],
    });
  });

  console.log(`\n${passed} tests passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

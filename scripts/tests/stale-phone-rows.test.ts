// The REVERSE check of the daily reconciliation (orphan phone rows, VP 09/12):
// lib/connectors/stale-numbers.ts + lib/connectors/number-reconcile.ts, with
// every side effect swapped (reconcileDeps: provider, alert sink, event log,
// rows, state store) and a stubbed fetch: no database, never a request.
//   1. which rows count as stale (SID or E.164 listed, the ignore list, dry
//      mocks, a legacy row without SID);
//   2. the provider's list is COMPLETE or nothing is reported: the REAL
//      lib/twilio-numbers.ts listIncomingNumbers over a 2-page answer; page 2
//      failing (5xx, timeout, malformed) → no stale count, no alert, the event
//      « stale check skipped: <reason> », the state kept;
//   3. the STATE-BASED alert over simulated runs (fixed instants, TZ pinned):
//      steady 2 for 24 h → 1 alert + 0 extra (then the daily reminder at
//      24 h); 2 → 3 → 1 alert; → 0 → 1 « back to zero »; a skipped run → no
//      alert, the state kept; a send that didn't go out → retried next run;
//   4. the alert names the numbers and the owning account id only;
//   5. the dry provider and an unreadable rows query → skipped, never a count;
//   6. the admin counts view's value: the last run's count, or « not checked »
//      when the last run skipped (never a stale zero); the FOUR states end to
//      end to the FR line (no run / skipped → the sentence, no digit; a real
//      run's 0 → « Numéros : 0 … »; 3 → « Numéros : 3 … »);
//   7. the BLIND SPOT: 3 consecutive skipped runs → ONE admin warning, a
//      daily reminder while it lasts, ONE recovery when a run completes.
// Mock data only (+1555…, +97225550…, ACmock). A +1555 number WITHOUT a SID is
// a dry mock (lib/phone/dry-provider.ts isDryNumber): legacy rows use +97225550….
import assert from "node:assert/strict";

// Pinned far from UTC and Israel: the logic must not read the local zone.
process.env.TZ = "Pacific/Kiritimati";
process.env.TWILIO_ACCOUNT_SID = "ACmock";
process.env.TWILIO_AUTH_TOKEN = "mock-token";
delete process.env.PROVIDER_NUMBERS_RECONCILE_IGNORE;

import type { StaleState as State } from "../../lib/connectors/stale-numbers";
import type { OwnedNumber, NumberProvider } from "../../lib/phone/provider";

type Alert = { key: string; subject: string; body: string; severity?: string };
type Logged = { event: string; message: string; metadata?: Record<string, unknown> };

const ACC_A = "00000000-0000-4000-8000-00000000a001";
const ACC_B = "00000000-0000-4000-8000-00000000a002";
const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-03T06:00:00Z"); // the daily run (06:00 UTC), the cron's hour

async function main() {
  const { findStaleRows, decideStaleAlert, REMINDER_AFTER_MS, staleCountView, staleNumbersForAdmin, nextSkippedState, nextCheckedState } = await import("../../lib/connectors/stale-numbers");
  const { reconcileDeps, reconcileProviderNumbers, runProviderReconcileSafe } = await import("../../lib/connectors/number-reconcile");
  const { listIncomingNumbers } = await import("../../lib/twilio-numbers");

  // ── 1. which rows count ─────────────────────────────────────────────────
  {
    const listed: OwnedNumber[] = [
      { sid: "PNmock1", phoneNumber: "+15550000001", friendlyName: "" },
      { sid: "PNmock2", phoneNumber: "+97225550099", friendlyName: "" },
    ];
    const rows = [
      { e164: "+15550000001", sid: "PNmock1", userId: ACC_A }, // both listed
      { e164: "+15550000002", sid: "PNmock2", userId: ACC_A }, // SID listed (E.164 renamed) → held
      { e164: "+97225550099", sid: "", userId: ACC_A }, // legacy row without SID, E.164 listed → held
      { e164: "+15550000004", sid: "PNmock4", userId: ACC_B }, // gone → stale
      { e164: "+97225550003", sid: "", userId: ACC_B }, // legacy, gone → stale
      { e164: "+15550000005", sid: "PNmock5", userId: ACC_A }, // ignored by E.164
      { e164: "+15550000006", sid: "PNmock6", userId: ACC_A }, // ignored by SID
      { e164: "+15559720001", sid: "", userId: ACC_A }, // a dry mock number: never at a provider
    ];
    const stale = findStaleRows(rows, listed, new Set(["+15550000005", "PNmock6"]));
    assert.deepEqual(stale, [
      { e164: "+15550000004", accountId: ACC_B },
      { e164: "+97225550003", accountId: ACC_B },
    ]);
    // A dry-SHAPED number WITH a SID is a real row: counted.
    assert.equal(findStaleRows([{ e164: "+15559720001", sid: "PNreal", userId: ACC_A }], [], new Set()).length, 1);
    console.log("ok: stale = rows whose SID and E.164 are both unlisted (ignore list honoured, dry mocks skipped)");
  }

  // ── harness ─────────────────────────────────────────────────────────────
  const alerts: Alert[] = [];
  const logged: Logged[] = [];
  let store: State | null = null;
  let rows = [
    { e164: "+15550000011", sid: "PNmock11", userId: ACC_A },
    { e164: "+15550000012", sid: "PNmock12", userId: ACC_B },
    { e164: "+15550000013", sid: "PNmock13", userId: ACC_B },
  ];
  let listed: OwnedNumber[] = [];
  let listFails: Error | null = null;
  let sendOk = true;
  const provider: NumberProvider = {
    kind: "twilio",
    search: async () => [],
    purchase: async () => Promise.reject(new Error("never")),
    listOwned: async () => {
      if (listFails) throw listFails;
      return listed;
    },
    release: async () => Promise.reject(new Error("never")),
    addToTrunk: async () => Promise.reject(new Error("never")),
    removeFromTrunk: async () => Promise.reject(new Error("never")),
  };
  reconcileDeps.provider = async () => provider;
  reconcileDeps.alert = (async (a: Alert) => {
    alerts.push(a);
    return sendOk;
  }) as typeof reconcileDeps.alert;
  reconcileDeps.log = (async (ev: Logged) => void logged.push(ev)) as typeof reconcileDeps.log;
  reconcileDeps.known = async () => new Set(rows.flatMap((r) => [r.e164, r.sid]));
  let rowsFail = false;
  reconcileDeps.phoneRows = async () => {
    if (rowsFail) throw new Error("mock rows read failure");
    return rows;
  };
  reconcileDeps.staleStore = {
    read: async () => (store ? (JSON.parse(JSON.stringify(store)) as State) : null),
    write: async (s) => {
      store = JSON.parse(JSON.stringify(s)) as State;
    },
  };
  const own = (...e164: string[]): OwnedNumber[] => e164.map((e) => ({ sid: `PNmock${e.slice(-2)}`, phoneNumber: e, friendlyName: "" }));
  const staleAlerts = () => alerts.filter((a) => a.key.startsWith("provider_numbers_stale"));
  const kinds = () => staleAlerts().map((a) => a.key.split(":")[0]);
  const reset = () => {
    alerts.length = 0;
    logged.length = 0;
    store = null;
    listFails = null;
    sendOk = true;
    rowsFail = false;
  };
  const at = (h: number) => new Date(T0 + h * HOUR);

  // ── 2. a COMPLETE list or nothing: the real 2-page Twilio list ──────────
  {
    reset();
    let page2: () => Promise<Response> = async () => new Response(JSON.stringify({ incoming_phone_numbers: [{ sid: "PNmock12", phone_number: "+15550000012", friendly_name: "" }], next_page_uri: null }));
    const pages: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      pages.push(url);
      if (url.includes("Page=1")) return page2();
      return new Response(
        JSON.stringify({
          incoming_phone_numbers: [{ sid: "PNmock11", phone_number: "+15550000011", friendly_name: "" }],
          next_page_uri: "/2010-04-01/Accounts/ACmock/IncomingPhoneNumbers.json?PageSize=1000&Page=1&PageToken=PAmock",
        }),
      );
    }) as typeof fetch;
    const twilioLike: NumberProvider = { ...provider, listOwned: (o) => listIncomingNumbers(o ?? {}) };
    reconcileDeps.provider = async () => twilioLike;

    // PRESENCE first (the sensor): both pages answer, +…13 is on neither → ONE alert captured by this sink.
    const okRun = await reconcileProviderNumbers(at(0));
    assert.equal(pages.length, 2, "both pages read");
    assert.deepEqual([okRun.listed, okRun.stale], [2, 1], `page 2's number is held, +…13 is stale (${JSON.stringify(okRun)})`);
    assert.deepEqual(kinds(), ["provider_numbers_stale"], "the sink sees a real stale alert");
    assert.ok(staleAlerts()[0].body.includes("+15550000013") && !staleAlerts()[0].body.includes("+15550000012"));

    // Page 2 failing: 5xx, timeout, malformed (a 200 without its list).
    const failures: Array<[string, () => Promise<Response>, string]> = [
      ["5xx", async () => new Response("upstream error", { status: 503 }), "list_failed"],
      ["timeout", async () => Promise.reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")), "list_timeout"],
      ["malformed", async () => new Response(JSON.stringify({ next_page_uri: null })), "list_failed"],
    ];
    for (const [label, answer, reason] of failures) {
      reset();
      pages.length = 0;
      page2 = answer;
      const r = await runProviderReconcileSafe(at(0));
      assert.equal(pages.length, 2, `${label}: page 1 answered, page 2 asked`);
      assert.ok("error" in r, `${label}: no summary, no stale count (${JSON.stringify(r)})`);
      assert.deepEqual(staleAlerts(), [], `${label}: no stale alert`);
      const skipped = logged.filter((l) => l.event === "provider_numbers_stale_check_skipped");
      assert.deepEqual(skipped.map((l) => l.message), [`stale check skipped: ${reason}`], `${label}: the skipped event`);
      assert.ok(!logged.some((l) => l.event === "provider_numbers_stale_checked"), `${label}: no count logged`);
      const s = store as State | null;
      assert.deepEqual([s?.lastRunChecked, s?.skipReason, s?.count], [false, reason, null], `${label}: the run recorded as skipped`);
    }
    reconcileDeps.provider = async () => provider;
    console.log("ok: the list is complete or nothing is reported (2 pages; page 2 failing / timing out / malformed → skipped, no count, no alert)");
  }

  // ── 3. the state-based alert over simulated runs ────────────────────────
  {
    reset();
    // Rows 11/12/13; the provider lists only 11 → 2 stale (12, 13).
    listed = own("+15550000011");
    const counts: Array<number | null> = [];
    for (let h = 0; h < 24; h++) counts.push((await reconcileProviderNumbers(at(h))).stale);
    assert.ok(counts.every((c) => c === 2), `steady 2 (${counts.join(",")})`);
    assert.deepEqual(kinds(), ["provider_numbers_stale"], "steady 2 for 24 h → ONE alert, ZERO extra");
    // The daily reminder exists (presence), once, after a day.
    assert.equal(REMINDER_AFTER_MS, 24 * HOUR - 30 * 60_000);
    await reconcileProviderNumbers(at(24));
    await reconcileProviderNumbers(at(25));
    assert.deepEqual(kinds(), ["provider_numbers_stale", "provider_numbers_stale_reminder"], "one reminder a day while non-zero");

    // A skipped run → no alert, the state kept.
    const before = JSON.parse(JSON.stringify(store)) as State;
    listFails = new Error("Twilio list 503: mock");
    const skipped = await runProviderReconcileSafe(at(26));
    listFails = null;
    assert.ok("error" in skipped);
    assert.equal(staleAlerts().length, 2, "a skipped run → no alert");
    const s = store as unknown as State;
    assert.deepEqual([s.announced, s.since, s.lastAlertAt, s.count], [before.announced, before.since, before.lastAlertAt, before.count], "the announced state kept");
    assert.deepEqual([s.lastRunChecked, s.skipReason], [false, "list_failed"]);
    await reconcileProviderNumbers(at(27));
    assert.equal(staleAlerts().length, 2, "the next checked run, same set → still nothing (the state survived the skip)");

    // 2 → 3 → ONE alert.
    rows = [...rows, { e164: "+15550000014", sid: "PNmock14", userId: ACC_A }];
    await reconcileProviderNumbers(at(28));
    await reconcileProviderNumbers(at(29));
    assert.deepEqual(kinds().slice(2), ["provider_numbers_stale"], "2 → 3 → one alert");
    assert.match(staleAlerts()[2].subject, /: 3$/);
    assert.match(staleAlerts()[2].body, /\(was 2\)/);

    // → 0 → ONE « back to zero ».
    listed = own("+15550000011", "+15550000012", "+15550000013", "+15550000014");
    await reconcileProviderNumbers(at(30));
    await reconcileProviderNumbers(at(31));
    await reconcileProviderNumbers(at(60));
    assert.deepEqual(kinds().slice(3), ["provider_numbers_stale_cleared"], "→ 0 → one back to zero, then nothing");
    assert.equal(staleAlerts()[3].severity, "info");
    assert.deepEqual([(store as unknown as State).announced, (store as unknown as State).count], [[], 0]);
    console.log("ok: state-based alert (steady → 1 + 0 extra in 24 h, daily reminder, change → 1, → 0 → 1, skipped → none, state kept)");
  }
  {
    // A send that didn't go out (quiet hours / channels down) → the next run retries; then nothing more.
    reset();
    listed = own("+15550000011");
    sendOk = false;
    await reconcileProviderNumbers(at(0));
    sendOk = true;
    await reconcileProviderNumbers(at(1));
    await reconcileProviderNumbers(at(2));
    assert.deepEqual(kinds(), ["provider_numbers_stale", "provider_numbers_stale"], "not delivered → retried once, then quiet");
    // The decision itself is pure: same set, inside a day → nothing.
    const s = store as unknown as State;
    assert.equal(decideStaleAlert(s, s.announced.map((e) => ({ e164: e, accountId: ACC_A })), T0 + 3 * HOUR), null);
    console.log("ok: an alert that did not go out is retried on the next run");
  }

  // ── 4. the alert names the numbers and the owning account id only ───────
  {
    reset();
    rows = [
      { e164: "+15550000021", sid: "PNmock21", userId: ACC_A },
      { e164: "+97225550022", sid: "", userId: ACC_B },
    ];
    listed = [];
    await reconcileProviderNumbers(at(0));
    const [a] = staleAlerts();
    const items = a.body.split("\n").filter((l) => l.startsWith("- "));
    assert.deepEqual(items, [`- +15550000021 | account ${ACC_A}`, `- +97225550022 | account ${ACC_B}`]);
    assert.ok(!/PNmock|@|example/.test(a.body + a.subject), `nothing else (${a.body})`);
    assert.ok(/nothing was deleted/i.test(a.body), "says it is read-only");
    const checked = logged.find((l) => l.event === "provider_numbers_stale_checked");
    assert.deepEqual(checked?.metadata, { stale: 2, alert: "changed", sent: true }, "the event carries counts only");
    console.log("ok: the alert names E.164 + account id only; the event carries counts only");
  }

  // ── 5. never a count from the dry provider or an unreadable rows query ──
  {
    reset();
    reconcileDeps.provider = async () => ({ ...provider, kind: "dry" });
    const r = await reconcileProviderNumbers(at(0));
    assert.equal(r.stale, null);
    assert.deepEqual(logged.filter((l) => l.event === "provider_numbers_stale_check_skipped").map((l) => l.message), ["stale check skipped: provider_not_real"]);
    reconcileDeps.provider = async () => provider;
    reset();
    rowsFail = true;
    const r2 = await reconcileProviderNumbers(at(0));
    assert.equal(r2.stale, null);
    assert.deepEqual(staleAlerts(), []);
    assert.deepEqual(logged.filter((l) => l.event === "provider_numbers_stale_check_skipped").map((l) => l.message), ["stale check skipped: rows_read_failed"]);
    assert.equal((store as unknown as State).lastRunChecked, false);
    console.log("ok: dry provider / rows unreadable → skipped, no count, no alert");
  }

  // ── 7. the BLIND SPOT: 3 consecutive skipped runs → one warning ─────────
  {
    reset();
    rows = [{ e164: "+15550000041", sid: "PNmock41", userId: ACC_A }];
    listed = own("+15550000041");
    const blind = () => alerts.filter((a) => a.key.startsWith("provider_numbers_stale_blind"));
    const blindKinds = () => blind().map((a) => a.key.split(":")[0]);
    const D = 24;
    // PROBE first: a real blind-spot warning through this same sink is captured (a throwaway run of 3 skips).
    listFails = new Error("Twilio list 503: mock");
    for (let d = 0; d < 3; d++) await runProviderReconcileSafe(at(d * D));
    assert.deepEqual(blindKinds(), ["provider_numbers_stale_blind"], "the sink captures a real blind-spot warning");
    reset();
    rows = [{ e164: "+15550000041", sid: "PNmock41", userId: ACC_A }];
    listed = own("+15550000041");
    await reconcileProviderNumbers(at(-D)); // a completed run before: counter 0, nothing announced
    assert.deepEqual(blind(), []);
    listFails = new Error("Twilio list 503: mock");
    await runProviderReconcileSafe(at(0));
    await runProviderReconcileSafe(at(D));
    assert.deepEqual(blind(), [], "2 consecutive skips → nothing");
    assert.equal((store as unknown as State).consecutiveSkips, 2);
    await runProviderReconcileSafe(at(2 * D));
    assert.deepEqual(blindKinds(), ["provider_numbers_stale_blind"], "the 3rd → ONE warning");
    assert.equal(blind()[0].subject, "stale check not run for 3 days: list_failed");
    assert.equal(blind()[0].severity, "warning");
    assert.ok(!/\+1555|account/.test(blind()[0].body), "names no number and no account");
    await runProviderReconcileSafe(at(2 * D + 2));
    assert.equal(blind().length, 1, "a 4th the same day → nothing more");
    await runProviderReconcileSafe(at(3 * D));
    assert.deepEqual(blindKinds(), ["provider_numbers_stale_blind", "provider_numbers_stale_blind_reminder"], "the next day, still skipping → ONE reminder");
    assert.match(blind()[1].subject, /^stale check still not run \(5 consecutive skipped runs\): list_failed$/);
    listFails = null;
    await reconcileProviderNumbers(at(3 * D + 1));
    assert.deepEqual(blindKinds().slice(2), ["provider_numbers_stale_blind_recovered"], "a completed run → ONE recovery");
    assert.equal(blind()[2].severity, "info");
    assert.deepEqual([(store as unknown as State).consecutiveSkips, (store as unknown as State).blindAlertAt], [0, null], "the counter reset, nothing announced");
    await reconcileProviderNumbers(at(4 * D));
    assert.equal(blind().length, 3, "then nothing");
    // An unsent warning is retried on the next skipped run.
    reset();
    listFails = new Error("Twilio list 503: mock");
    for (let d = 0; d < 2; d++) await runProviderReconcileSafe(at(d * D));
    sendOk = false;
    await runProviderReconcileSafe(at(2 * D));
    sendOk = true;
    await runProviderReconcileSafe(at(2 * D + 1));
    await runProviderReconcileSafe(at(2 * D + 2));
    assert.deepEqual(blindKinds(), ["provider_numbers_stale_blind", "provider_numbers_stale_blind"], "unsent → retried once, then quiet");
    console.log("ok: blind spot (2 skips → nothing; 3rd → 1 warning; same day → nothing; next day → 1 reminder; completed → 1 recovery + reset; unsent → retried)");
  }

  // ── 6. the admin view's value: the last run's count, or « not checked » ──
  {
    assert.equal(staleCountView(null), null, "before the first run: nothing");
    const checked = nextCheckedState(null, [{ e164: "+15550000031", accountId: ACC_A }, { e164: "+15550000032", accountId: ACC_A }], "changed", true, T0);
    assert.deepEqual(staleCountView(checked), { kind: "count", n: 2 });
    assert.deepEqual(staleCountView(nextCheckedState(checked, [], "cleared", true, T0 + HOUR)), { kind: "count", n: 0 }, "a checked zero is a zero");
    const skipped = nextSkippedState(checked, "list_failed", T0 + HOUR);
    assert.equal(skipped.count, 2, "the state keeps the old count…");
    assert.deepEqual(staleCountView(skipped), { kind: "not_checked" }, "…but the view never shows it as current");
    assert.deepEqual(staleCountView(nextSkippedState(null, "list_failed", T0)), { kind: "not_checked" }, "a first run skipped: not checked, never a zero");
    const mem = (st: State | null) => ({ read: async () => st, write: async () => undefined });
    assert.equal(await staleNumbersForAdmin(mem(checked)), 2, "admin value: the count");
    assert.equal(await staleNumbersForAdmin(mem(skipped)), null, "admin value: skipped → null");
    assert.equal(await staleNumbersForAdmin(mem(null)), null, "admin value: no run yet → null");
    // The FOUR states end to end (state → admin value → the FR line): « 0 » only after a REAL checked run.
    const { formatStaleNumbersLine } = await import("../../lib/admin/voice-counts-policy");
    const { readFileSync } = await import("node:fs");
    const fr = (JSON.parse(readFileSync(new URL("../../messages/fr.json", import.meta.url), "utf8")) as { AdminVoiceCounts: { numbers: string; numbersNotChecked: string } }).AdminVoiceCounts;
    const checkedZero = nextCheckedState(checked, [], "cleared", true, T0 + HOUR);
    const checkedThree = nextCheckedState(null, ["+15550000051", "+15550000052", "+15550000053"].map((e164) => ({ e164, accountId: ACC_A })), "changed", true, T0);
    const lineOf = async (st: State | null) => formatStaleNumbersLine(fr, await staleNumbersForAdmin(mem(st)));
    const SENTENCE = "Numéros : vérification non faite au dernier passage";
    const noRun = await lineOf(null);
    assert.equal(noRun, SENTENCE, "four states: no run yet → the skipped sentence");
    assert.ok(!/\d/.test(noRun), "four states: no run yet → no digit (never « 0 enregistrés »)");
    assert.equal(await lineOf(skipped), SENTENCE, "four states: the last run skipped → the sentence");
    assert.equal(await staleNumbersForAdmin(mem(checkedZero)), 0, "four states: a real run's 0 is 0, not null");
    assert.equal(await lineOf(checkedZero), "Numéros : 0 enregistrés chez nous que l'opérateur ne liste plus", "four states: a real run with 0 → the line with 0");
    assert.equal(await lineOf(checkedThree), "Numéros : 3 enregistrés chez nous que l'opérateur ne liste plus", "four states: a real run with 3 → the line with 3");
    console.log("ok: the admin view value (count of the last run; « not checked » when it skipped; never a stale zero)");
  }

  console.log("stale-phone-rows: ok");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

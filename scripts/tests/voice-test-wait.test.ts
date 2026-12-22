// A microphone test refused by a limit: the card says WHICH limit and WHEN to try again. From the route's 429
// (limit + Retry-After) through vox's real adapter to the sentence, and reception's. No network, no microphone.
// Run with:  npx tsx scripts/tests/voice-test-wait.test.ts
import assert from "node:assert/strict";

import { LiveTestError, liveTestErrorFromResponse } from "../../components/live-test/live-test-error";
import { receptionTestFailure } from "../../components/voice-module-adapters/reception-test";
import { testWait } from "../../components/voice-module-adapters/test-wait";
import { createVoxStartTest } from "../../components/voice-module-adapters/vox-test";
import { TEST_CARD_MESSAGES, toVoiceTestFailure, voiceTestErrorMessage } from "../../components/voice-module/test-messages";

type L = "fr" | "en" | "he";
const says = (e: unknown, l: L = "fr") => {
  const f = toVoiceTestFailure(e);
  return voiceTestErrorMessage(l, f.reason, f.minutes, false, null, f.wait ?? null);
};
const at = (iso: string) => Date.parse(iso);

async function vox(body: unknown, retryAfter: string | null, now: number, timeZone?: string): Promise<unknown> {
  const start = createVoxStartTest(
    { connectorId: "c", profile: {}, now: () => now, timeZone },
    {
      fetch: async () => new Response(JSON.stringify(body), { status: 429, headers: retryAfter ? { "Retry-After": retryAfter } : {} }),
      getUserMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
      loadRoom: async () => assert.fail("no room on a refusal"),
    },
  );
  return start().then(() => assert.fail("refused"), (e: unknown) => e);
}
const refused = (limit: string) => ({ error: "rate_limited", scope: "account", limit });

async function main() {
  const now = at("2026-12-22T14:00:00Z");
  // 1. vox, each limit.
  assert.equal(says(await vox(refused("hour"), "700", now)), "Vous avez fait beaucoup de tests en une heure. Réessayez dans 12 min.");
  assert.equal(says(await vox(refused("agent"), "200", now)), "Vous avez fait beaucoup de tests en quelques minutes. Réessayez dans 4 min.");
  assert.equal(says(await vox({ error: "rate_limited", scope: "global", limit: "global" }, "60", now)), "Beaucoup de tests sont en cours en ce moment. Réessayez dans 1 min.");
  // 2. The day: the account's zone decides the time AND the day. 14:00 UTC + 8 h 30 = 22:30 UTC.
  const s = String(8.5 * 3600);
  assert.equal(says(await vox(refused("day"), s, now, "Europe/Paris")), "Vous avez atteint le nombre de tests de la journée. Réessayez aujourd'hui à 23:30.");
  assert.equal(says(await vox(refused("day"), s, now, "Asia/Jerusalem")), "Vous avez atteint le nombre de tests de la journée. Réessayez demain à 00:30.");
  assert.equal(says(await vox(refused("day"), String(17 * 3600), now, "Asia/Jerusalem"), "en"), "You have reached the number of tests for the day. Try again tomorrow at 09:00.");
  assert.equal(says(await vox(refused("day"), String(40 * 60), now, "Europe/Paris")), "Vous avez atteint le nombre de tests de la journée. Réessayez aujourd'hui à 15:40.");
  console.log("ok: 1. vox: hour, a few minutes, all accounts, the day in the account's zone");

  // 3. The time is never too early (rounded up), across midnight and the end of the summer time too.
  assert.deepEqual(testWait("day", 61, at("2026-12-22T22:58:30Z"), "Europe/Paris"), { limit: "day", clock: { day: "tomorrow", time: "00:00" } });
  assert.deepEqual(testWait("day", 3600, at("2026-10-25T00:30:00Z"), "Europe/Paris"), { limit: "day", clock: { day: "today", time: "02:30" } });
  assert.ok(testWait("day", 3600, now, "Not/AZone")?.clock, "an unknown zone: the browser's, no crash");
  // 4. Truly not known: the sentence without a time; an unknown limit with a time: the minutes.
  const plain = TEST_CARD_MESSAGES.fr.errors;
  assert.equal(says(await vox(refused("hour"), null, now)), plain.rateLimitedNoTime);
  assert.equal(says(await vox({ error: "rate_limited" }, "120", now)), plain.rateLimited.replace("{minutes}", "2"));
  for (const odd of ["constructor", "", 5, null]) assert.equal(testWait(odd, 60, now), null, String(odd));
  console.log("ok: 2. rounding, zones, not known");

  // 5. Reception: its own hourly limit, and the one of all accounts.
  const r = (scope: string) => receptionTestFailure(liveTestErrorFromResponse(429, JSON.stringify({ error: "rate_limited", scope }), "600"));
  assert.equal(says(r("account"), "he"), TEST_CARD_MESSAGES.he.errors.limitHour.replace("{minutes}", "10"));
  assert.equal(says(r("global")), "Beaucoup de tests sont en cours en ce moment. Réessayez dans 10 min.");
  assert.equal(says(receptionTestFailure(new LiveTestError("rate_limited", 3))), plain.rateLimited.replace("{minutes}", "3"));
  // 6. Every sentence in three languages, its place filled, the all-accounts one never says « you ».
  for (const l of ["fr", "en", "he"] as const) {
    const e = TEST_CARD_MESSAGES[l].errors;
    for (const k of ["limitHour", "limitRecent", "limitBusy"] as const) assert.equal(e[k].split("{minutes}").length, 2, `${l}.${k}`);
    for (const k of ["limitDayToday", "limitDayTomorrow"] as const) assert.equal(e[k].split("{time}").length, 2, `${l}.${k}`);
    assert.doesNotMatch(e.limitBusy, /vous avez|you have|ביצעתם|הגעתם/iu);
  }
  console.log("ok: 3. reception, three languages");
  console.log("ALL VOICE-TEST-WAIT TESTS PASSED");
}
void main().catch((e) => {
  console.error(e);
  process.exit(1);
});

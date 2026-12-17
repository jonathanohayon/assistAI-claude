// The EXPIRED-SUBSCRIPTION grace (lib/expired-grace.ts) and the inbound gate
// that applies it (lib/agent/session-config/trial-gate.ts):
//   1. expiredGraceState at the boundaries: paid_until + EXPIRED_GRACE_DAYS
//      (3) exactly → refused; 1 ms before → in grace; no paid_until → refused
//      (fail closed); admin / active / trialing / trial_paused → nothing;
//   2. inboundTrialRefusal: expired in grace → served (null), past the grace /
//      no paid_until → cause "expired", admin exempt; active → null without
//      a read; trialing / trial_paused still take the trial path (the count
//      read is reached: unchanged);
//   3. agentState: cause "expired" → subscription_inactive (the other causes unchanged);
//   4. the 403 body: { error: "trial_exhausted", language } for fr / en / he,
//      no language for anything else, never another key; its language is
//      what the 200 config serves (inboundCallLanguages, the same function).
// The DB paths (the real handler's 403 / 200 / event cause, the dispatcher)
// are in agent-state-db and campaign-dispatch-tick-db.
// NETWORK: fetch, sockets and DNS are blocked BEFORE any import below; any
// attempt fails the test. No DATABASE_URL: a DB read throws (asserted where reached).
// Run with:  npx tsx scripts/tests/expired-grace.test.ts

import assert from "node:assert/strict";
import dns from "node:dns";
import net from "node:net";

const attempts: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  attempts.push(`fetch ${u}`);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  attempts.push(`socket ${JSON.stringify(args[0])}`);
  throw new Error("test: no socket");
} as typeof net.Socket.prototype.connect;
(dns as { lookup: unknown }).lookup = (host: string) => {
  attempts.push(`dns ${host}`);
  throw new Error("test: no DNS");
};
(dns.promises as { lookup: unknown }).lookup = async (host: string) => {
  attempts.push(`dns ${host}`);
  throw new Error("test: no DNS");
};
delete process.env.DATABASE_URL;

const DAY = 24 * 60 * 60 * 1000;
const PAID_UNTIL = new Date("2026-12-10T12:00:00.000Z");
const GRACE_END = new Date(PAID_UNTIL.getTime() + 3 * DAY);
const at = (ms: number) => new Date(ms);

async function main() {
  const { EXPIRED_GRACE_DAYS, EXPIRED_GRACE_MS, expiredGraceState, expiredGraceView } = await import("../../lib/expired-grace");
  const { inboundTrialRefusal, trialExhaustedBody } = await import("../../lib/agent/session-config/trial-gate");
  const { inboundCallLanguages } = await import("../../lib/agent/inbound-served-engine");
  const { trialReason } = await import("../../lib/agent-state/decide");

  // ── 1. The state function ─────────────────────────────────────────────
  assert.equal(EXPIRED_GRACE_DAYS, 3);
  assert.equal(EXPIRED_GRACE_MS, 3 * DAY);
  const expired = { subscriptionStatus: "expired", paidUntil: PAID_UNTIL, role: "user" };
  assert.deepEqual(expiredGraceState(expired, PAID_UNTIL), { inGrace: true, graceEndsAt: GRACE_END, refused: false }, "at paid_until: in grace");
  assert.deepEqual(expiredGraceState(expired, at(GRACE_END.getTime() - 1)), { inGrace: true, graceEndsAt: GRACE_END, refused: false }, "1 ms before 3 days: in grace");
  assert.deepEqual(expiredGraceState(expired, GRACE_END), { inGrace: false, graceEndsAt: GRACE_END, refused: true }, "exactly 3 days: refused");
  assert.deepEqual(expiredGraceState(expired, at(GRACE_END.getTime() + DAY)), { inGrace: false, graceEndsAt: GRACE_END, refused: true }, "past: refused");
  assert.deepEqual(expiredGraceState({ ...expired, paidUntil: PAID_UNTIL.toISOString() }, GRACE_END).refused, true, "an ISO paid_until reads the same");
  assert.deepEqual(expiredGraceState({ ...expired, paidUntil: null }, PAID_UNTIL), { inGrace: false, graceEndsAt: null, refused: true }, "no paid_until: fail closed");
  assert.deepEqual(expiredGraceState({ ...expired, paidUntil: "not a date" }, PAID_UNTIL).refused, true, "an unreadable paid_until: fail closed");
  const none = { inGrace: false, graceEndsAt: null, refused: false };
  assert.deepEqual(expiredGraceState({ ...expired, role: "admin" }, at(GRACE_END.getTime() + DAY)), none, "admin: exempt");
  for (const s of ["active", "trialing", "trial_paused", "cancelled", ""]) {
    assert.deepEqual(expiredGraceState({ subscriptionStatus: s, paidUntil: PAID_UNTIL, role: "user" }, at(GRACE_END.getTime() + DAY)), none, `${s}: not concerned`);
  }
  assert.deepEqual(expiredGraceState(null, PAID_UNTIL), none, "no account: nothing");
  assert.deepEqual(expiredGraceView(expiredGraceState(expired, PAID_UNTIL)), { inGrace: true, graceEndsAt: GRACE_END.toISOString(), refused: false }, "the page view: ISO");
  console.log("ok: 1. expiredGraceState: in grace until paid_until + 3 days (exclusive), refused from it, no paid_until refused, admin / other statuses untouched");

  // ── 2. The inbound gate ───────────────────────────────────────────────
  const user = (o: Partial<Parameters<typeof inboundTrialRefusal>[0]>) => ({
    id: "00000000-0000-4000-8000-0000000e0001",
    subscriptionStatus: "expired",
    trialEndsAt: null,
    role: "user",
    trialRestartedAt: null,
    paidUntil: PAID_UNTIL,
    ...o,
  });
  assert.equal(await inboundTrialRefusal(user({}), at(PAID_UNTIL.getTime() + DAY)), null, "expired within the grace: served");
  assert.equal(await inboundTrialRefusal(user({}), at(GRACE_END.getTime() - 1)), null, "1 ms before the grace ends: served");
  assert.deepEqual(await inboundTrialRefusal(user({}), GRACE_END), { trialSecondsUsed: 0, cause: "expired" }, "grace over: refused, cause expired");
  assert.deepEqual(await inboundTrialRefusal(user({ paidUntil: null }), PAID_UNTIL), { trialSecondsUsed: 0, cause: "expired" }, "no paid_until: refused");
  assert.equal(await inboundTrialRefusal(user({ role: "admin" }), at(GRACE_END.getTime() + DAY)), null, "admin: exempt");
  assert.equal(await inboundTrialRefusal(user({ subscriptionStatus: "active", paidUntil: at(GRACE_END.getTime() - 10 * DAY) }), GRACE_END), null, "active (even with an old paid_until): served, no read");
  // trialing / trial_paused: unchanged, they still take the trial path, whose
  // first step is the call count (a DB read: no DATABASE_URL here → it throws).
  for (const s of ["trialing", "trial_paused"]) {
    await assert.rejects(inboundTrialRefusal(user({ subscriptionStatus: s, trialEndsAt: PAID_UNTIL }), GRACE_END), /DATABASE_URL/, `${s}: the trial path (count read) is reached, as before`);
  }
  console.log("ok: 2. inboundTrialRefusal: in grace served, past grace / no paid_until cause expired, admin exempt, active served, trial statuses take the trial path");

  // ── 3. agentState reason ──────────────────────────────────────────────
  assert.equal(trialReason("expired"), "subscription_inactive");
  assert.equal(trialReason("time"), "trial_ended");
  assert.equal(trialReason("paused"), "trial_ended");
  assert.equal(trialReason("minutes"), "trial_minutes_exhausted");
  assert.equal(trialReason(null), null);
  console.log("ok: 3. agentState: expired → subscription_inactive, trial causes unchanged");

  // ── 4. The 403 body ───────────────────────────────────────────────────
  const cfg = (primaryLanguage: string | null) => ({ primaryLanguage, personaConfig: null }) as Parameters<typeof trialExhaustedBody>[0];
  for (const l of ["fr", "en", "he"]) {
    const body = trialExhaustedBody(cfg(l));
    assert.equal(JSON.stringify(body), JSON.stringify({ error: "trial_exhausted", language: l }), `${l}: carried`);
    assert.equal(body.language, inboundCallLanguages(cfg(l), null).callLanguage.language, `${l}: the language the 200 serves`);
  }
  for (const l of ["ar", "ru", "", "FR"]) {
    assert.equal(JSON.stringify(trialExhaustedBody(cfg(l))), JSON.stringify({ error: "trial_exhausted" }), `"${l}": no recording, no language key`);
  }
  // A missing primary language: the call is in "fr" (the served default), so the body says fr.
  assert.equal(inboundCallLanguages(cfg(null), null).callLanguage.language, "fr");
  assert.equal(JSON.stringify(trialExhaustedBody(cfg(null))), JSON.stringify({ error: "trial_exhausted", language: "fr" }));
  // Never anything else, whatever the config carries.
  const rich = { ...cfg("he"), id: "x", userId: "secret-user", instructions: "persona", ownerWhatsapp: "+15555550199" } as unknown as Parameters<typeof trialExhaustedBody>[0];
  assert.deepEqual(Object.keys(trialExhaustedBody(rich)), ["error", "language"], "only error + language");
  console.log("ok: 4. 403 body: language fr / en / he (= the 200's), omitted otherwise, nothing else");

  assert.deepEqual(attempts, [], "no network attempt");
  console.log("ALL EXPIRED-GRACE TESTS PASSED (0 network attempts)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

// The reception dashboard's full-screen gate decision (lib/dashboard-gate.ts
// dashboardGateKind): an EXPIRED paid account gets NO gate during its 3-day
// grace and the "subscription" gate after it (or at once without paid_until);
// trials keep today's rule ("trial"); active / admin / leads: no gate.
// NETWORK: fetch, sockets and DNS are blocked BEFORE any import below; any
// attempt fails the test. Pure: no DB.
// Run with:  npx tsx scripts/tests/dashboard-gate.test.ts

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
const NOW = new Date("2026-12-17T10:00:00.000Z");
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

async function main() {
  const { dashboardGateKind } = await import("../../lib/dashboard-gate");
  type Acct = NonNullable<Parameters<typeof dashboardGateKind>[0]>;
  const acct = (o: Partial<Acct>): Acct => ({
    subscriptionStatus: "active",
    subscriptionPlan: "global",
    subscriptionPeriod: "monthly",
    trialEndsAt: null,
    paidUntil: null,
    role: "user",
    site: "reception",
    ...o,
  });
  const cases: Array<[string, Acct | null, "trial" | "subscription" | null]> = [
    ["expired 1 day ago (in grace) → no gate", acct({ subscriptionStatus: "expired", paidUntil: ago(1) }), null],
    ["expired 3 days minus 1 ms ago (in grace) → no gate", acct({ subscriptionStatus: "expired", paidUntil: new Date(NOW.getTime() - 3 * DAY + 1) }), null],
    ["expired exactly 3 days ago → subscription", acct({ subscriptionStatus: "expired", paidUntil: ago(3) }), "subscription"],
    ["expired 4 days ago → subscription", acct({ subscriptionStatus: "expired", paidUntil: ago(4) }), "subscription"],
    ["expired, no paid_until → subscription (fail closed)", acct({ subscriptionStatus: "expired", paidUntil: null }), "subscription"],
    ["expired, a trial end in the past too, in grace → no gate", acct({ subscriptionStatus: "expired", paidUntil: ago(1), trialEndsAt: ago(30) }), null],
    ["trial_paused → trial", acct({ subscriptionStatus: "trial_paused", trialEndsAt: ago(2) }), "trial"],
    ["trialing past its end → trial", acct({ subscriptionStatus: "trialing", trialEndsAt: ago(0.01) }), "trial"],
    ["trialing running → no gate", acct({ subscriptionStatus: "trialing", trialEndsAt: ago(-5) }), null],
    ["active → no gate", acct({ subscriptionStatus: "active", paidUntil: ago(-20) }), null],
    ["active, paid_until passed (cron not run yet) → no gate", acct({ subscriptionStatus: "active", paidUntil: ago(1) }), null],
    ["admin expired past grace → no gate", acct({ role: "admin", subscriptionStatus: "expired", paidUntil: ago(10) }), null],
    ["admin trial_paused → no gate", acct({ role: "admin", subscriptionStatus: "trial_paused", trialEndsAt: ago(2) }), null],
    ["leads expired past grace → no gate (no account trial gate there, as today)", acct({ site: "leads", subscriptionStatus: "expired", paidUntil: ago(10) }), null],
    ["vox trial_paused → trial (account trial applies)", acct({ site: "vox", subscriptionStatus: "trial_paused", trialEndsAt: ago(2) }), "trial"],
    ["no account → no gate", null, null],
  ];
  for (const [name, a, want] of cases) assert.equal(dashboardGateKind(a, NOW), want, name);
  console.log(`ok: ${cases.length} cases: expired in grace no gate, past grace / no paid_until "subscription", trials "trial", active / admin / leads none`);
  assert.deepEqual(attempts, [], "no network attempt");
  console.log("ALL DASHBOARD-GATE TESTS PASSED (0 network attempts)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

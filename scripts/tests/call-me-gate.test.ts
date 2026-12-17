// Call-me's account gate (lib/call-me-gate.ts callMeAccountRefusal): refused
// BEFORE dialling on the inbound gate's own rule (inboundTrialRefusal), the
// account row and the trial count injected (no DB):
//   trial_paused / trialing past its end / trialing out of minutes → "trial_exhausted";
//   expired past the grace / expired without paid_until → "subscription_expired";
//   trialing within its limits / expired in grace / active / admin / unknown → null (dial).
// The route itself (403 + no dial through the recorded dialler): vox-reception-routes-db §1b.
// NETWORK: fetch, sockets and DNS are blocked BEFORE any import below; any
// attempt fails the test. No DATABASE_URL: the injected deps are the only reads.
// Run with:  npx tsx scripts/tests/call-me-gate.test.ts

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
const UID = "00000000-0000-4000-8000-0000000ca11e";

async function main() {
  const { callMeAccountRefusal } = await import("../../lib/call-me-gate");
  const { TRIAL_SECONDS_LIMIT } = await import("../../lib/trial");
  type Deps = NonNullable<Parameters<typeof callMeAccountRefusal>[1]>;
  type User = NonNullable<Awaited<ReturnType<Deps["loadUser"]>>>;
  const user = (o: Partial<User>): User => ({
    id: UID,
    subscriptionStatus: "active",
    trialEndsAt: null,
    role: "user",
    trialRestartedAt: null,
    paidUntil: null,
    site: "reception",
    ...o,
  });
  let counted = 0;
  const deps = (u: User | null, seconds = 0): Deps => ({
    loadUser: async (id) => {
      assert.equal(id, UID, "the route's account is the one read");
      return u;
    },
    countSeconds: async () => {
      counted++;
      return seconds;
    },
  });
  const cases: Array<[string, Deps, "trial_exhausted" | "subscription_expired" | null]> = [
    ["trial_paused", deps(user({ subscriptionStatus: "trial_paused", trialEndsAt: ago(2) })), "trial_exhausted"],
    ["trialing past its end", deps(user({ subscriptionStatus: "trialing", trialEndsAt: ago(0.01) })), "trial_exhausted"],
    ["trialing, minutes used up", deps(user({ subscriptionStatus: "trialing", trialEndsAt: ago(-5) }), TRIAL_SECONDS_LIMIT), "trial_exhausted"],
    ["trialing within its limits", deps(user({ subscriptionStatus: "trialing", trialEndsAt: ago(-5) }), TRIAL_SECONDS_LIMIT - 60), null],
    ["expired in grace", deps(user({ subscriptionStatus: "expired", paidUntil: ago(1) })), null],
    ["expired past the grace", deps(user({ subscriptionStatus: "expired", paidUntil: ago(4) })), "subscription_expired"],
    ["expired without paid_until", deps(user({ subscriptionStatus: "expired", paidUntil: null })), "subscription_expired"],
    ["active", deps(user({})), null],
    ["admin trial_paused", deps(user({ role: "admin", subscriptionStatus: "trial_paused", trialEndsAt: ago(2) })), null],
    ["admin expired past grace", deps(user({ role: "admin", subscriptionStatus: "expired", paidUntil: ago(10) })), null],
    ["unknown account", deps(null), null],
  ];
  for (const [name, d, want] of cases) assert.equal(await callMeAccountRefusal(UID, d, NOW), want, name);
  assert.ok(counted > 0, "the trial count the inbound gate reads was consulted (one source)");
  console.log(`ok: ${cases.length} cases: paused / ended / out of minutes → trial_exhausted; expired past grace / no paid_until → subscription_expired; running trial / in grace / active / admin → dial`);
  assert.deepEqual(attempts, [], "no network attempt");
  console.log("ALL CALL-ME-GATE TESTS PASSED (0 network attempts)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

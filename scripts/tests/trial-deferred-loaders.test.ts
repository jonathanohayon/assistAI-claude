// VP 17/12: a DEFERRED account (the trial history could not be asked at
// verification) in the LOADERS, data only (the owner's line is the FE's):
//   1. vox account (loadVoxAccount): trialDeferred = { cause } from the
//      reader's row; trialReused false even if the reader also says reused
//      (a deferred account never had a trial); trialPaused true; a reader
//      without `deferred`, absent, or throwing → null (fail-open, as before);
//      a malformed cause → null;
//   2. vox billing (loadVoxBilling) and wizard (loadVoxWizard) carry the
//      account's trialDeferred;
//   3. the real reader's rule (trialDeferredFrom) on a users row;
//   4. the admin number-standing view carries the facts' trialDeferred
//      (« essai différé »), null when absent; the fresh-trial button is
//      offered (trial_paused is a fresh-trial status).
// The network is stubbed BEFORE any project module is imported; any attempt
// fails the test. Mock data only, no DB.
// Run with:  npx tsx scripts/tests/trial-deferred-loaders.test.ts

import assert from "node:assert/strict";
import dns from "node:dns";
import net from "node:net";

const networkAttempts: string[] = [];
globalThis.fetch = (async (input: string | URL | Request) => {
  const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  networkAttempts.push(`fetch ${u}`);
  throw new Error(`test: no network (${u})`);
}) as typeof fetch;
net.Socket.prototype.connect = function () {
  networkAttempts.push("socket connect");
  throw new Error("test: no network (socket)");
} as typeof net.Socket.prototype.connect;
(dns.promises as { lookup: unknown }).lookup = async (host: string) => {
  networkAttempts.push(`dns ${host}`);
  throw new Error("test: no DNS");
};
delete process.env.DATABASE_URL;

const NOW = new Date("2026-12-17T10:00:00.000Z");

async function main() {
  // Presence control: the stubs do record an attempt (then the log is reset).
  await fetch("http://stub-check.example.com/").catch(() => {});
  assert.deepEqual(networkAttempts, ["fetch http://stub-check.example.com/"], "the network stub records");
  networkAttempts.length = 0;

  await import("./lib/site-render-harness");
  const { loadVoxAccount } = await import("../../app/vox-site/[locale]/compte/account-source");
  type VoxAccountDeps = import("../../app/vox-site/[locale]/compte/account-source").VoxAccountDeps;
  const { loadVoxBilling } = await import("../../app/vox-site/[locale]/compte/billing-source");
  type VoxBillingDeps = import("../../app/vox-site/[locale]/compte/billing-source").VoxBillingDeps;
  const { loadVoxWizard } = await import("../../app/vox-site/[locale]/compte/wizard-source");
  const { defaultConnectorLimits } = await import("../../lib/connectors/limits");
  const { defaultProductCatalogue } = await import("../../lib/product-catalogue");
  const { voxPricing } = await import("../../components/vox/pricing");
  const { trialDeferredFrom } = await import("../../lib/trial-history");
  const { numberStandingView } = await import("../../lib/admin/number-standing-view");
  type ConnectorsPageView = import("../../lib/connectors/types").ConnectorsPageView;

  const page: ConnectorsPageView = {
    connectors: [],
    limits: { max: 1, used: 0, inTrial: true },
    canAdd: { ok: true, price: null },
    legacyConversion: { willConvert: false, numberE164: null },
  };
  const ENV = { CLIENT_AGENT: "all", CONNECTORS_WRITE: "on", CONNECTOR_NUMBERS: "dry" };
  type Reader = VoxAccountDeps["loadTrialState"];
  const deps = (loadTrialState: Reader): VoxAccountDeps => ({
    userId: async () => "user-mock",
    isAdmin: async () => false,
    loadPage: async () => page,
    loadVoiceChoice: async () => null,
    env: ENV,
    ...(loadTrialState ? { loadTrialState } : {}),
  });

  // ── 1. The account loader ──────────────────────────────────────────────
  for (const cause of ["key_missing", "lookup_failed"] as const) {
    const a = await loadVoxAccount("fr", deps(async () => ({ paused: true, reused: false, deferred: { cause } })));
    assert.deepEqual(a.trialDeferred, { cause }, `${cause}: exposed`);
    assert.equal(a.trialReused, false);
    assert.equal(a.trialPaused, true, "a deferred account is paused");
  }
  const both = await loadVoxAccount("fr", deps(async () => ({ paused: true, reused: true, deferred: { cause: "key_missing" } })));
  assert.equal(both.trialReused, false, "deferred wins: never « already used »");
  assert.deepEqual(both.trialDeferred, { cause: "key_missing" });
  const reused = await loadVoxAccount("fr", deps(async () => ({ paused: true, reused: true, deferred: null })));
  assert.equal(reused.trialReused, true, "control: a returning account is still reused");
  assert.equal(reused.trialDeferred, null);
  for (const [label, reader] of [
    ["no deferred field", async () => ({ paused: true, reused: false })],
    ["absent reader", undefined],
    ["throwing reader", async () => Promise.reject(new Error("mock read error"))],
    ["malformed cause", async () => ({ paused: true, reused: false, deferred: { cause: "nope" } as never })],
  ] as const) {
    const a = await loadVoxAccount("fr", deps(reader as Reader));
    assert.equal(a.trialDeferred, null, `${label} → null`);
  }
  console.log("ok: vox account loader: trialDeferred { cause } | null, never reused, paused; fail-open null");

  // ── 2. Billing and wizard carry it ─────────────────────────────────────
  const reader: Reader = async () => ({ paused: true, reused: false, deferred: { cause: "lookup_failed" } });
  const billingDeps: VoxBillingDeps = {
    ...deps(reader),
    loadAccount: async () => ({ subscriptionStatus: "trial_paused", trialEndsAt: NOW.toISOString(), paidUntil: null, role: "user", site: "vox" }),
    trialSecondsUsed: async () => 0,
    loadPayments: async () => [],
    loadConnectorRows: async () => [],
    loadPricing: async () => voxPricing({ catalogue: defaultProductCatalogue() }),
    loadConnectorLimits: async () => defaultConnectorLimits(),
    loadUsage: async () => null,
    loadNumberReleasedAtPause: async () => false,
    supportEmail: null,
    now: () => NOW,
  };
  const b = await loadVoxBilling("fr", billingDeps);
  assert.deepEqual(b.trialDeferred, { cause: "lookup_failed" }, "billing");
  assert.equal(b.trialReused, false);
  assert.deepEqual(b.account.trialDeferred, { cause: "lookup_failed" });
  const w = await loadVoxWizard("fr", deps(reader), null);
  assert.deepEqual(w.trialDeferred, { cause: "lookup_failed" }, "wizard");
  assert.equal(w.trialReused, false);
  console.log("ok: vox billing + wizard loaders carry trialDeferred");

  // ── 3. The reader's rule on a users row ────────────────────────────────
  assert.equal(trialDeferredFrom({ trialDeferredAt: null, trialDeferredCause: null }), null);
  assert.deepEqual(trialDeferredFrom({ trialDeferredAt: NOW, trialDeferredCause: "key_missing" }), { cause: "key_missing" });
  assert.deepEqual(trialDeferredFrom({ trialDeferredAt: NOW, trialDeferredCause: "weird" }), { cause: "lookup_failed" }, "an unknown stored cause still reads deferred");
  assert.equal(trialDeferredFrom({ trialDeferredAt: null, trialDeferredCause: "key_missing" }), null, "the timestamp decides");
  console.log("ok: trialDeferredFrom (the dashboard layout's and trialStateFor's rule)");

  // ── 4. The admin view ──────────────────────────────────────────────────
  const facts = {
    role: "user",
    subscriptionStatus: "trial_paused",
    site: "vox",
    trialEndsAt: NOW,
    trialRestartedAt: null,
    counts: { lifetime: 0, held: 0 },
    standing: { cost: null, refusal: "account_inactive" as const },
  };
  const v = numberStandingView({ ...facts, trialDeferred: { cause: "key_missing" } });
  assert.deepEqual(v.trialDeferred, { cause: "key_missing" }, "the admin view exposes the cause");
  assert.equal(v.freshTrial, true, "the fresh-trial button is offered (starts the deferred trial)");
  assert.equal(numberStandingView(facts).trialDeferred, null, "absent → null");
  console.log("ok: admin number-standing view: trialDeferred { cause } | null; fresh-trial offered");

  assert.deepEqual(networkAttempts, [], "no network attempt");
  console.log("ok: no network attempt");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

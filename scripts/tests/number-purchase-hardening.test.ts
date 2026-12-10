// Number purchase hardening, the pure part (a FAKE provider, no DB, no network):
//   (a) a failed DB step AFTER the trunk add: the best-effort trunk REMOVAL's
//       failure is reported to the caller (onTrunkRemoveFailed, a reason
//       class), never thrown; a hung removal is bounded (trunkRemoveTimeoutMs,
//       reported "timeout"); the number is still released and the answer
//       keeps its shape;
//   (b) the trunk add gets a timeout (trunkAddTimeoutMs): a hung add answers
//       stage "trunk" (unknown) instead of hanging, nothing is persisted or
//       released (the cleanup settles it), and the add's late completion
//       does nothing;
//   (d) boundedTrunkCall (the reconcile's trunk removal): a reason class on
//       failure, "timeout" at the bound, never throws.
// The claim-level behaviour (the admin event, the claim "unknown") and the
// cleanup's reconcile (its trunk removal) are in
// scripts/tests/number-purchase-hardening-db.test.ts
// (bash scripts/number-purchase-hardening-db.sh).
// Mock data only (+1555).

import assert from "node:assert/strict";

import type { NumberProvider } from "../../lib/phone/provider";
import { boundedTrunkCall, provisionNumber, TRUNK_ADD_TIMEOUT_MS, TRUNK_REMOVE_TIMEOUT_MS, trunkErrorReason } from "../../lib/phone/provision";

const N = "+15550000001";

type Fail = Partial<Record<"addToTrunk" | "removeFromTrunk" | "release", boolean>> & { hangAddToTrunk?: boolean; hangRemoveFromTrunk?: boolean };

function fake(fail: Fail = {}) {
  const calls: string[] = [];
  let finishAdd: (() => void) | null = null;
  let finishRemove: (() => void) | null = null;
  const p: NumberProvider = {
    kind: "twilio",
    search: async () => [],
    listOwned: async () => [],
    purchase: async ({ phoneNumber, friendlyName }) => {
      calls.push(`purchase ${phoneNumber}`);
      return { sid: "PNmock1", phoneNumber, friendlyName };
    },
    release: async (sid) => {
      calls.push(`release ${sid}`);
      if (fail.release) throw new Error("mock release error");
    },
    addToTrunk: async (e) => {
      calls.push(`trunk+ ${e}`);
      if (fail.hangAddToTrunk) {
        await new Promise<void>((resolve) => (finishAdd = resolve));
        calls.push(`trunk+ done ${e}`);
      }
      if (fail.addToTrunk) throw new Error("mock trunk error");
    },
    removeFromTrunk: async (e) => {
      calls.push(`trunk- ${e}`);
      if (fail.hangRemoveFromTrunk) {
        await new Promise<void>((resolve) => (finishRemove = resolve));
        calls.push(`trunk- done ${e}`);
      }
      if (fail.removeFromTrunk) throw new Error("mock trunk remove error");
    },
  };
  return { p, calls, finishAdd: () => (finishAdd as (() => void) | null)?.(), finishRemove: () => (finishRemove as (() => void) | null)?.() };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  // ── (a) the trunk removal's error after a failed DB step ───────────────
  {
    const { p, calls } = fake({ removeFromTrunk: true });
    const seen: unknown[] = [];
    const r = await provisionNumber({
      provider: p,
      phoneNumber: N,
      friendlyName: "f",
      rollbackTrunk: true,
      persist: async () => Promise.reject(new Error("mock db error")),
      onTrunkRemoveFailed: (reason) => void seen.push(reason),
    });
    assert.deepEqual(seen, ["error"], "the trunk removal failure is reported once, as a reason class");
    assert.deepEqual(calls, [`purchase ${N}`, `trunk+ ${N}`, `trunk- ${N}`, "release PNmock1"], "removal tried, then the number released");
    assert.deepEqual(r.ok ? null : [r.stage, r.error, "released" in r ? r.released : null], ["rollback", "mock db error", true], "the answer keeps its shape");
  }
  {
    // A removal that works reports nothing; a throwing reporter never breaks the rollback.
    const ok = fake();
    const seen: unknown[] = [];
    await provisionNumber({ provider: ok.p, phoneNumber: N, friendlyName: "f", rollbackTrunk: true, persist: async () => Promise.reject(new Error("x")), onTrunkRemoveFailed: (reason) => void seen.push(reason) });
    assert.equal(seen.length, 0, "a successful removal: nothing reported");
    const bad = fake({ removeFromTrunk: true });
    const r = await provisionNumber({
      provider: bad.p,
      phoneNumber: N,
      friendlyName: "f",
      rollbackTrunk: true,
      persist: async () => Promise.reject(new Error("x")),
      onTrunkRemoveFailed: () => {
        throw new Error("mock reporter error");
      },
    });
    assert.deepEqual(r.ok ? null : [r.stage, "released" in r ? r.released : null], ["rollback", true], "a throwing reporter: still released, never thrown");
  }
  {
    // Case C with a HUNG trunk removal: bounded, reported "timeout", the release still runs.
    const { p, calls, finishRemove } = fake({ hangRemoveFromTrunk: true });
    const seen: unknown[] = [];
    const call = provisionNumber({
      provider: p,
      phoneNumber: N,
      friendlyName: "f",
      rollbackTrunk: true,
      trunkRemoveTimeoutMs: 50,
      persist: async () => Promise.reject(new Error("mock db error")),
      onTrunkRemoveFailed: (reason) => void seen.push(reason),
    });
    const first = await Promise.race([call.then(() => "returned"), sleep(300).then(() => "hung")]);
    assert.equal(first, "returned", "a hung trunk removal no longer hangs the rollback");
    const r = await call;
    assert.deepEqual(seen, ["timeout"], "reported once, reason timeout");
    assert.deepEqual(calls, [`purchase ${N}`, `trunk+ ${N}`, `trunk- ${N}`, "release PNmock1"], "removal abandoned at the bound, then released");
    assert.deepEqual(r.ok ? null : [r.stage, r.error, "released" in r ? r.released : null], ["rollback", "mock db error", true], "the answer keeps its shape");
    finishRemove();
    await sleep(20);
    assert.deepEqual(seen, ["timeout"], "the late removal reports nothing more");
    assert.equal(calls.at(-1), `trunk- done ${N}`, "the late removal ended on its own");
  }
  // The reason class (what the event logs): never the message itself.
  assert.equal(trunkErrorReason(Object.assign(new Error("x"), { name: "TimeoutError" })), "timeout");
  assert.equal(trunkErrorReason(new Error("fetch failed")), "network");
  assert.equal(trunkErrorReason(new Error("connect ECONNREFUSED 127.0.0.1:443")), "network");
  assert.equal(trunkErrorReason(new Error("twirp error unauthenticated: 401")), "auth");
  assert.equal(trunkErrorReason(new Error("Inbound trunk ST_x introuvable")), "not_found");
  assert.equal(trunkErrorReason(new Error("LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET manquant")), "config");
  assert.equal(trunkErrorReason(new Error(`something about ${N}`)), "error");
  assert.equal(trunkErrorReason("not an error"), "error");
  console.log("ok: (a) a failed trunk removal is reported (reason class), never thrown; the release still runs");

  // ── (b) a hung trunk add ───────────────────────────────────────────────
  assert.equal(TRUNK_ADD_TIMEOUT_MS, 15_000, "the claim's trunk add bound");
  {
    const { p, calls, finishAdd } = fake({ hangAddToTrunk: true });
    let persisted = 0;
    const call = provisionNumber({
      provider: p,
      phoneNumber: N,
      friendlyName: "f",
      rollbackTrunk: true,
      trunkAddTimeoutMs: 50,
      persist: async () => ++persisted,
    });
    const first = await Promise.race([call.then(() => "returned"), sleep(300).then(() => "hung")]);
    assert.equal(first, "returned", "a hung trunk add returns at the timeout");
    const r = await call;
    assert.deepEqual(
      r,
      { ok: false, stage: "trunk", error: "trunk add timed out after 50 ms", purchased: { sid: "PNmock1", phoneNumber: N, friendlyName: "f" }, unknown: true },
      "stage trunk, unknown, the purchase kept",
    );
    assert.deepEqual(calls, [`purchase ${N}`, `trunk+ ${N}`], "nothing removed, nothing released: the cleanup settles it");
    // The late completion: no persist, no release, no second act.
    finishAdd();
    await sleep(50);
    assert.deepEqual(calls, [`purchase ${N}`, `trunk+ ${N}`, `trunk+ done ${N}`], "the late add finished on its own");
    assert.equal(persisted, 0, "the late add never reaches persist");
  }
  {
    // A late FAILURE of a timed-out add is dropped (no unhandled rejection).
    const { p, finishAdd } = fake({ hangAddToTrunk: true, addToTrunk: true });
    let unhandled = 0;
    const onUnhandled = () => void unhandled++;
    process.on("unhandledRejection", onUnhandled);
    try {
      const r = await provisionNumber({ provider: p, phoneNumber: N, friendlyName: "f", rollbackTrunk: true, trunkAddTimeoutMs: 20, persist: async () => 1 });
      assert.equal(r.ok ? null : r.stage, "trunk");
      finishAdd();
      await sleep(50);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
    assert.equal(unhandled, 0, "a late add failure is dropped");
  }
  {
    // Within the bound: the same answers as without it.
    const ok = fake();
    const r = await provisionNumber({ provider: ok.p, phoneNumber: N, friendlyName: "f", rollbackTrunk: true, trunkAddTimeoutMs: 1000, persist: async (b) => `row:${b.sid}` });
    assert.deepEqual(r.ok ? r.value : null, "row:PNmock1", "a prompt add → success");
    const bad = fake({ addToTrunk: true });
    const r2 = await provisionNumber({ provider: bad.p, phoneNumber: N, friendlyName: "f", rollbackTrunk: true, trunkAddTimeoutMs: 1000, persist: async () => 1 });
    assert.deepEqual(r2.ok ? null : [r2.stage, r2.error, "released" in r2 ? r2.released : null], ["rollback", "mock trunk error", true], "a prompt add failure → the rollback, as before");
    assert.deepEqual(bad.calls, [`purchase ${N}`, `trunk+ ${N}`, "release PNmock1"]);
  }
  console.log("ok: (b) a hung trunk add answers stage trunk (unknown) at the timeout; its late completion does nothing");

  // ── (d) boundedTrunkCall (the reconcile's trunk removal) ───────────────
  assert.equal(TRUNK_REMOVE_TIMEOUT_MS, 15_000, "the reconcile's trunk removal bound");
  assert.deepEqual(await boundedTrunkCall(async () => {}, 50), { ok: true });
  assert.deepEqual(await boundedTrunkCall(async () => Promise.reject(new Error("fetch failed")), 50), { ok: false, reason: "network" });
  assert.deepEqual(
    await boundedTrunkCall(() => {
      throw new Error("LIVEKIT_URL manquant");
    }, 50),
    { ok: false, reason: "config" },
    "a synchronous throw is caught too",
  );
  {
    let finish: () => void = () => {};
    let late = false;
    const t0 = Date.now();
    const r = await boundedTrunkCall(() => new Promise<void>((res) => (finish = () => res())).then(() => void (late = true)), 30);
    assert.deepEqual(r, { ok: false, reason: "timeout" }, "a hung call → timeout");
    assert.ok(Date.now() - t0 < 1000, "returns at the bound");
    finish();
    await sleep(20);
    assert.equal(late, true, "the late call ends on its own, its outcome dropped");
  }
  console.log("ok: (d) boundedTrunkCall: ok, reason class, timeout at the bound, never throws");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

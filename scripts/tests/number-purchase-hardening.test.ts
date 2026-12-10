// Number purchase hardening, the pure part (a FAKE provider, no DB, no network):
//   (a) a failed DB step AFTER the trunk add: the best-effort trunk REMOVAL's
//       error is reported to the caller (onTrunkRemoveError), never thrown;
//       the number is still released and the answer keeps its shape;
//   (b) the trunk add gets a timeout (trunkAddTimeoutMs): a hung add answers
//       stage "trunk" (unknown) instead of hanging, nothing is persisted or
//       released (the cleanup settles it), and the add's late completion
//       does nothing.
// The claim-level behaviour (the admin event, the claim "unknown") and the
// admin site check (c) are in scripts/tests/number-purchase-hardening-db.test.ts
// (bash scripts/number-purchase-hardening-db.sh).
// Mock data only (+1555).

import assert from "node:assert/strict";

import type { NumberProvider } from "../../lib/phone/provider";
import { provisionNumber } from "../../lib/phone/provision";

const N = "+15550000001";

type Fail = Partial<Record<"addToTrunk" | "removeFromTrunk" | "release", boolean>> & { hangAddToTrunk?: boolean };

function fake(fail: Fail = {}) {
  const calls: string[] = [];
  let finishAdd: (() => void) | null = null;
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
      if (fail.removeFromTrunk) throw new Error("mock trunk remove error");
    },
  };
  return { p, calls, finishAdd: () => (finishAdd as (() => void) | null)?.() };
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
      onTrunkRemoveError: (e: unknown) => void seen.push(e),
    } as Parameters<typeof provisionNumber>[0]);
    // PROBE (today): the removal error is swallowed, nobody hears of it.
    assert.equal(seen.length, 0, "today: the trunk removal error is swallowed");
    assert.deepEqual(calls, [`purchase ${N}`, `trunk+ ${N}`, `trunk- ${N}`, "release PNmock1"], "removal tried, then the number released");
    assert.deepEqual(r.ok ? null : [r.stage, r.error, "released" in r ? r.released : null], ["rollback", "mock db error", true], "the answer keeps its shape");
  }
  console.log("ok: (a) probe: a failed trunk removal is swallowed");

  // ── (b) a hung trunk add ───────────────────────────────────────────────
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
    } as Parameters<typeof provisionNumber>[0]);
    const first = await Promise.race([call.then(() => "returned"), sleep(300).then(() => "hung")]);
    // PROBE (today): the add has no timeout: the call never returns.
    assert.equal(first, "hung", "today: a hung trunk add hangs the purchase");
    assert.deepEqual(calls, [`purchase ${N}`, `trunk+ ${N}`]);
    finishAdd();
    await call;
    assert.equal(persisted, 1, "today: the late add carries on into persist");
  }
  console.log("ok: (b) probe: a hung trunk add hangs the call");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

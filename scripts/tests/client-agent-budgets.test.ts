// The connector test times the customer's agent out at its connector MODE's
// budget (lead 2.5 s, voice 2 s): the worker's own, so an agent that passes
// the test also answers in time on a call. Behavioural: the REAL safeFetch
// (its own timer) with an injected transport that answers after a set delay,
// on mocked timers (no real wait, no network: a mock resolver + transport).
// Run with:  npx tsx scripts/tests/client-agent-budgets.test.ts
import assert from "node:assert/strict";
import { mock } from "node:test";

import { CLIENT_AGENT_BUDGET_MS, clientAgentBudgetMode, clientAgentBudgetMs } from "../../lib/tools/client-agent-budgets";
import { checkAgentUrl, safeFetch, type ResolvedAddress, type Transport } from "../../lib/net/safe-url";
import { CLIENT_AGENT_TEST_BUDGET_MS, runClientAgentTest, runPublicAgentTest, type TestFetch } from "../../lib/tools/client-agent-test";

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (e) {
    console.error(`  FAIL ${name}`);
    throw e;
  }
}

const URL_OK = "https://agent.example.com/ask";
const PUBLIC4 = "93.184.215.14"; // what the mock resolver says agent.example.com is (never contacted)
const resolverFor = (address: string) => async (): Promise<ResolvedAddress[]> => [{ address, family: 4 }];

/** An agent that answers `{ answer }` after `latencyMs` (on the mocked clock). */
const slowAgent = (latencyMs: number): Transport => async ({ signal }) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(
      () => resolve({ status: 200, headers: {}, body: (async function* () { yield Buffer.from('{"answer":"We open at 9."}'); })() }),
      latencyMs,
    );
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("aborted"));
    });
  });

/** Runs `p` while moving the mocked clock 10 ms at a time (≤ 5 s). */
async function drive<T>(p: Promise<T>): Promise<T> {
  let done = false;
  const out = p.finally(() => {
    done = true;
  });
  for (let i = 0; i < 500 && !done; i++) {
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(10);
  }
  return out;
}

async function main() {
  const address = PUBLIC4;
  assert.ok((await checkAgentUrl(URL_OK, { resolver: resolverFor(address) })).ok, "the mock address passes the guard");

  const fetchWith = (latencyMs: number): TestFetch => (url, init, opts) =>
    safeFetch(url, init, { ...opts, resolver: resolverFor(address), transport: slowAgent(latencyMs) });
  const run = (mode: "lead" | "voice", latencyMs: number) =>
    drive(runClientAgentTest({ url: URL_OK, secret: null, language: "fr", mode }, { fetch: fetchWith(latencyMs) }));

  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  try {
    await test("an agent answering in 2.2 s: PASSES a lead connector's test (2.5 s budget)", async () => {
      const r = await run("lead", 2200);
      assert.equal(r.ok, true, JSON.stringify(r));
      assert.equal(r.mode, "lead");
      assert.equal(r.budgetMs, 2500);
      assert.ok(r.ms! >= 2200 && r.ms! <= 2220, `ms ≈ 2200 (got ${r.ms})`);
    });
    await test("an agent answering in 2.2 s: FAILS a voice connector's test (timeout at 2 s), the time measured", async () => {
      const r = await run("voice", 2200);
      assert.deepEqual([r.ok, !r.ok && r.reason, r.mode, r.budgetMs], [false, "timeout", "voice", 2000], JSON.stringify(r));
      assert.ok(r.ms! >= 2000 && r.ms! <= 2020, `ms ≈ the 2 s budget (got ${r.ms})`);
    });
    await test("an agent answering in 1.8 s: passes both, ms ≈ 1800", async () => {
      for (const mode of ["lead", "voice"] as const) {
        const r = await run(mode, 1800);
        assert.equal(r.ok, true, `${mode}: ${JSON.stringify(r)}`);
        assert.equal(r.budgetMs, CLIENT_AGENT_BUDGET_MS[mode]);
        assert.ok(r.ms! >= 1800 && r.ms! <= 1820, `${mode}: ms ≈ 1800 (got ${r.ms})`);
      }
    });
    await test("no mode = the lead budget (2.2 s passes)", async () => {
      const r = await drive(runClientAgentTest({ url: URL_OK, secret: null, language: "fr" }, { fetch: fetchWith(2200) }));
      assert.deepEqual([r.ok, r.mode, r.budgetMs], [true, "lead", 2500]);
    });
    await test("the public test keeps the lead budget and its shape (unchanged in this PR)", async () => {
      const ok = await drive(runPublicAgentTest({ url: URL_OK, language: "fr" }, { fetch: fetchWith(2200) }));
      assert.equal(ok.ok, true);
      assert.deepEqual(Object.keys(ok).sort(), ["ms", "ok"]);
      const ko = await drive(runPublicAgentTest({ url: URL_OK, language: "fr" }, { fetch: fetchWith(2600) }));
      assert.deepEqual(ko, { ok: false, reason: "timeout" });
    });
  } finally {
    mock.timers.reset();
  }

  await test("the budgets mirror the worker: lead 2500 (src/client-agent.ts:25), voice 2000 (src/brain-mode.ts:44 = TURN_BUDGET_MS)", () => {
    assert.deepEqual({ ...CLIENT_AGENT_BUDGET_MS }, { lead: 2500, voice: 2000 });
    assert.ok(Object.isFrozen(CLIENT_AGENT_BUDGET_MS));
    assert.equal(CLIENT_AGENT_TEST_BUDGET_MS, CLIENT_AGENT_BUDGET_MS.lead, "the old export is the lead budget");
    assert.deepEqual([clientAgentBudgetMs("voice"), clientAgentBudgetMs("lead"), clientAgentBudgetMs(undefined), clientAgentBudgetMs("x")], [2000, 2500, 2500, 2500]);
    assert.deepEqual([clientAgentBudgetMode("voice"), clientAgentBudgetMode(null)], ["voice", "lead"]);
  });

  console.log("client-agent-budgets: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

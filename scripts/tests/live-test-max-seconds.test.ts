// The reception live-test token returns the session's REAL time limit
// (maxSeconds, integer seconds): the account's voice profile maxDurationMin x 60,
// resolved by the same functions the call config and the worker use. Additive:
// every other field of the 200 is unchanged; a resolution failure omits the
// field (fail-open). The vox mic route keeps its own 120 (not touched here).
// Every I/O is injected; the token is signed with DUMMY keys. Mock data only.
// Run with:  npx tsx scripts/tests/live-test-max-seconds.test.ts

import assert from "node:assert/strict";

import { NextRequest } from "next/server";

import { handleLiveTestToken, type LiveTestDeps } from "../../lib/live-test/handler";
import { liveTestMaxSeconds } from "../../lib/live-test/max-seconds";
import { mintLiveTestToken } from "../../lib/live-test/mint";
import { VOICE_TEST_MAX_SECONDS } from "../../lib/live-test/policy";

const DUMMY = { url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" };
const TENANT = "00000000-0000-4000-8000-0000000000a1";
const AGENT = "00000000-0000-4000-8000-0000000000c3";
const TOKEN_TTL_SEC = 15 * 60;

// `stored` stands for agent_configs.voice_profile; `throws` simulates a failed read.
function post(opts: { stored?: unknown; throws?: boolean; noDep?: boolean }, body?: unknown) {
  const deps: LiveTestDeps = {
    session: async () => ({ userId: TENANT, email: "owner@example.com" }),
    configured: () => true,
    resolveScope: async (me) => ({ userId: me }),
    outboundGate: async () => null,
      accountRefusal: async () => null,
    claim: async () => ({ ok: true }) as never,
    findOutboundAgent: async (a, u) => (a === AGENT && u === TENANT ? AGENT : null),
    mint: (input) => mintLiveTestToken(DUMMY, input),
    logLimiterError: async () => {},
    ...(opts.noDep
      ? {}
      : {
          maxSeconds: async (_u: string, testAgentId: string | null) => {
            if (opts.throws) throw new Error("db down");
            return testAgentId ? liveTestMaxSeconds(null) : liveTestMaxSeconds(opts.stored ?? null);
          },
        }),
  };
  const req = new NextRequest("http://localhost/api/live-test/token", {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return handleLiveTestToken(req, deps).then(async (res) => ({ status: res.status, json: (await res.json()) as Record<string, unknown> }));
}

async function main() {
  // Default profile (NULL, {}) -> 30 min.
  assert.equal(liveTestMaxSeconds(null), 1800);
  assert.equal(liveTestMaxSeconds({}), 1800);
  {
    const r = await post({ stored: null });
    assert.equal(r.status, 200);
    assert.equal(r.json.maxSeconds, 1800);
    assert.deepEqual(Object.keys(r.json).sort(), ["identity", "maxSeconds", "roomName", "start", "token", "url"]);
  }
  // A stored maxDurationMin 5 -> 300 (and the other stored fields do not matter).
  assert.equal((await post({ stored: { maxDurationMin: 5 } })).json.maxSeconds, 300);
  assert.equal((await post({ stored: { maxDurationMin: 60, bargeIn: false } })).json.maxSeconds, 3600);
  // Out of range stored values: the SAME resolution as the call config. The
  // stored profile fails the schema, so the served profile is the default
  // (30 min), which is what the worker then caps at.
  for (const bad of [0, 61, 90, -3, 4.5, "5", null]) {
    assert.equal(liveTestMaxSeconds({ maxDurationMin: bad }), 1800, `stored ${JSON.stringify(bad)}`);
  }
  // Always an integer number of seconds within 60..3600.
  for (const v of [1, 7, 30, 60]) {
    const s = liveTestMaxSeconds({ maxDurationMin: v });
    assert.ok(Number.isInteger(s) && s === v * 60);
  }
  // The real limit is NOT the join TTL (presence control for the mutant below).
  assert.notEqual(liveTestMaxSeconds(null), TOKEN_TTL_SEC);
  assert.notEqual((await post({ stored: { maxDurationMin: 5 } })).json.maxSeconds, TOKEN_TTL_SEC);

  // Outbound-agent test: no profile is served, so the default cap.
  assert.equal((await post({ stored: { maxDurationMin: 5 } }, { agentId: AGENT })).json.maxSeconds, 1800);

  // Fail-open: a failed resolution OMITS the field, the token is still served.
  for (const o of [{ throws: true }, { noDep: true }]) {
    const r = await post(o);
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json).sort(), ["identity", "roomName", "start", "token", "url"]);
    assert.ok(!("maxSeconds" in r.json));
  }

  // The vox mic route's own limit is unchanged.
  assert.equal(VOICE_TEST_MAX_SECONDS, 120);
  console.log("live-test max-seconds: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

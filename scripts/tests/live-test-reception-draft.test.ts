// The receptionist's live test plays the panel's UNSAVED draft voice (« test
// what you see »): lib/live-test/reception-draft.ts, its token branch
// (lib/live-test/handler.ts + mint.ts mintReceptionDraftToken) and its call
// config side (voice-test-profile.ts parseVoiceTestParam scope, the
// receptionDraftSessionRow entry of lib/agent/session-config/inbound.ts).
// Pure: every I/O injected, tokens signed with DUMMY keys, mock data only.
//   1. the draft shape (vox's): warmth / emotion / language → 400 "not served
//      on this line"; engine / model / unknown keys / a non-stop speed → 400;
//   2. the speed stop ↔ pace round trip (SPEED_STOP_TO_PACE / PACE_TO_SPEED_STOP);
//   3. condition 3: the draft goes through THE reception save's gate
//      (planReceptionVoiceV2Write) in dry run: same result, same 400 / 403;
//      a voiceId-only draft = the equivalent v1 patch, the same session voice;
//   4. condition 1: no profile → the token handler's response and mint input
//      are today's (the draft deps never called); with a profile → the
//      voice_test metadata { source, userId, scope, profile } (no
//      connectorId), always a plain-object profile with the scope, TTL = cap
//      + join margin, maxSeconds = the cap; a refused draft → the save's
//      status / body, nothing counted, nothing signed;
//   5. the `voiceTest` param's scope: the worker's exact encoding decodes;
//      a closed enum; every other marker keeps today's shape;
//   6. condition 4: two concurrent sessions on the same account row, one with
//      the draft marker and one real call: only the test gets the draft
//      voice, the real call the STORED one; the row is never mutated; a
//      connector route, a marker without scope, a refused draft → stored.
// The same paths through the real buildInboundConfig and the real DB:
// scripts/tests/live-test-reception-draft-db.test.ts.
// Run with:  npx tsx scripts/tests/live-test-reception-draft.test.ts

import assert from "node:assert/strict";

import { NextRequest } from "next/server";
import { DEFAULT_VOICE_V2, mergeVoiceV2, PACE_TO_SPEED_STOP, SPEED_STOP_TO_PACE, STYLE_STOPS, toVoiceV1, type VoiceV2 } from "tamara-voice";

import { handleLiveTestToken, type LiveTestDeps } from "../../lib/live-test/handler";
import { liveTestMaxSeconds } from "../../lib/live-test/max-seconds";
import { mintLiveTestToken, mintReceptionDraftToken } from "../../lib/live-test/mint";
import { draftRefusal, RECEPTION_DRAFT_SCOPE, VOICE_TEST_JOIN_MARGIN_SEC } from "../../lib/live-test/policy";
import { planReceptionDraft, receptionDraftSessionRow, receptionDraftV1Patch } from "../../lib/live-test/reception-draft";
import { parseVoiceTestParam } from "../../lib/live-test/voice-test-profile";
import { inboundTodayVoice } from "../../lib/voice/inbound-call-voice";
import { planReceptionVoiceV2Write } from "../../lib/voice/reception-v2-write";
import { setVoiceContractFallbackSink } from "../../lib/voice/read";

for (const k of Object.keys(process.env)) assert.ok(!k.startsWith("LIVEKIT"), "run without any signer env");
setVoiceContractFallbackSink(() => {});

const J = (x: unknown) => JSON.stringify(x);
const DUMMY = { url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" };
const TENANT = "00000000-0000-4000-8000-0000000000a1";
const CONNECTOR = "00000000-0000-4000-8000-0000000000c1";
const COLUMNS = { voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: 8 };
const merged = (s: VoiceV2, p: unknown) => {
  const r = mergeVoiceV2(s, p);
  assert.ok(r.ok, J(r));
  return r.value;
};
// A real v2 row (warmth / emotion / language stored by an admin) and a v1-era NULL row.
const V2_TONED = merged(DEFAULT_VOICE_V2, { style: { warmth: 3, emotion: 1 }, language: { preferred: "fr" } });
const STORED: Record<string, unknown> = { "v2 toned": V2_TONED, "null (v1 era)": null };
const NOT_SERVED = (k: string) => `voice.${k}: not served on this line`;
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o), "utf8").toString("base64url");
const claims = (token: string) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) as Record<string, unknown>;

// ONE clock for a token mint. The LiveKit SDK (livekit-server-sdk AccessToken.toJwt → jose) reads
// the clock TWICE: setExpirationTime(ttl) = now + ttl, then setNotBefore(new Date()) = now again. If
// a whole second ticks between the two reads, exp - nbf = ttl - 1 (main's red, 1829 !== 1830 on
// 890e47a0). `withClock` makes every zero-argument `new Date()` / `Date.now()` return the next value
// of `ticks` (the last one repeats), so a mint sees exactly the instants the test chooses.
async function withClock<T>(ticks: readonly number[], fn: () => Promise<T>): Promise<T> {
  const RealDate = globalThis.Date;
  let i = 0;
  const next = () => ticks[Math.min(i++, ticks.length - 1)];
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(next());
      else super(...(args as [string | number | Date]));
    }
    static now() {
      return next();
    }
  }
  globalThis.Date = ClockDate as DateConstructor;
  try {
    return await fn();
  } finally {
    globalThis.Date = RealDate;
  }
}
/** A frozen instant, well inside a second (no boundary can be crossed). */
const FROZEN = Date.UTC(2026, 11, 17, 10, 0, 0, 500);

function test(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve(fn()).then(() => console.log(`  ok - ${name}`));
}

async function main() {
  // ── 1. The draft shape ──────────────────────────────────────────────────
  await test("0. the token's TTL with one clock vs a clock that ticks a second mid-mint (main's red on 890e47a0)", async () => {
    const input = { userId: TENANT, email: null, profile: {}, ttlSec: 1830 };
    const ttlOf = (t: { token: string }) => {
      const c = claims(t.token);
      return Number(c.exp) - Number(c.nbf);
    };
    // The mint reads the clock 3 times: the room name (Date.now), then the SDK's exp (now + ttl) and
    // its nbf (now). 1 ms before a second boundary, then the boundary: exp's second ≠ nbf's second.
    const BOUNDARY = Date.UTC(2026, 11, 17, 10, 0, 1, 0);
    const straddling = await withClock([BOUNDARY - 1, BOUNDARY - 1, BOUNDARY], () => mintReceptionDraftToken(DUMMY, input));
    assert.equal(ttlOf(straddling), 1829, "REPRODUCED: two clock reads across a second → exp - nbf = ttl - 1 (CI's 1829 !== 1830)");
    // The same mint on ONE frozen instant: exactly the TTL.
    const frozen = await withClock([FROZEN], () => mintReceptionDraftToken(DUMMY, input));
    assert.equal(ttlOf(frozen), 1830, "one clock → exp - nbf = ttl exactly");
    // Product note: a real token can be 1 s short the same way (the SDK's two reads): harmless (the
    // session's own cap is maxSeconds, enforced by the worker; the token only bounds the join).
  });

  await test("1. warmth / emotion / language → 400 not served on this line (refused, never dropped)", () => {
    const cases: Array<[unknown, string[]]> = [
      [{ style: { warmth: 3 } }, [NOT_SERVED("style.warmth")]],
      [{ style: { emotion: 1 } }, [NOT_SERVED("style.emotion")]],
      [{ language: { preferred: "fr" } }, [NOT_SERVED("language")]],
      // Even at the middle stop, even next to honoured keys.
      [{ voiceId: "cedar", style: { speed: 3, warmth: 2 } }, [NOT_SERVED("style.warmth")]],
      [{ voiceId: "cedar", style: { speed: 3, warmth: 1, emotion: 4 }, language: { preferred: "en" } }, [NOT_SERVED("language"), NOT_SERVED("style.warmth"), NOT_SERVED("style.emotion")]],
    ];
    for (const [profile, fields] of cases) {
      const r = receptionDraftV1Patch(profile);
      assert.deepEqual(r, { ok: false, status: 400, body: { error: "invalid_voice_config", fields } }, J(profile));
      for (const [name, stored] of Object.entries(STORED)) {
        const p = planReceptionDraft({ profile, storedVoiceConfig: stored, storedColumns: COLUMNS, actor: "tenant" });
        assert.deepEqual(p, r, `${name}: the gate refuses before the plan`);
      }
    }
  });
  await test("1. engine / model / unknown keys / a non-stop speed / a non-object → 400", () => {
    const cases: Array<[unknown, string[]]> = [
      [{ engine: "openai" }, ["voice.engine: not allowed"]],
      [{ model: "gpt-realtime-2" }, ["voice.model: not allowed"]],
      [{ pace: "fast" }, ["voice.pace: unknown"]],
      [{ style: { tone: 1 } }, ["voice.style.tone: unknown"]],
      [{ style: { speed: 5 } }, ["voice.style.speed: not a stop"]],
      [{ style: { speed: "3" } }, ["voice.style.speed: not a stop"]],
      [{ style: { speed: 2.5 } }, ["voice.style.speed: not a stop"]],
      [{ style: "fast" }, ["voice.style: not an object"]],
      [null, ["voice: not an object"]],
      [["cedar"], ["voice: not an object"]],
      ["cedar", ["voice: not an object"]],
    ];
    for (const [profile, fields] of cases) assert.deepEqual(receptionDraftV1Patch(profile), { ok: false, status: 400, body: { error: "invalid_voice_config", fields } }, J(profile));
  });

  // ── 2. The speed stop ↔ pace round trip ─────────────────────────────────
  await test("2. every stop → its pace → the same stop; the plan serves that pace", () => {
    assert.equal(STYLE_STOPS.length, 5);
    for (const stop of STYLE_STOPS) {
      const pace = SPEED_STOP_TO_PACE[stop];
      assert.equal(PACE_TO_SPEED_STOP[pace], stop, `stop ${stop} ↔ ${pace}`);
      const shaped = receptionDraftV1Patch({ style: { speed: stop } });
      assert.ok(shaped.ok);
      assert.deepEqual(shaped.v1Patch, { pace });
      assert.deepEqual(shaped.draft, { style: { speed: stop } });
      for (const [name, stored] of Object.entries(STORED)) {
        const p = planReceptionDraft({ profile: { style: { speed: stop } }, storedVoiceConfig: stored, storedColumns: COLUMNS, actor: "tenant" });
        assert.ok(p.ok, `${name} stop ${stop}: ${J(p)}`);
        assert.equal(toVoiceV1(p.voiceConfig).pace, pace, `${name}: the session's pace`);
        assert.equal((p.columns.voiceProfile as { pace: string }).pace, pace, `${name}: the served pace column`);
        // A stored v2 row: the merged speed stop is the draft's (the middle stop stored absent).
        if (stored !== null) assert.equal(p.voiceConfig.style?.speed ?? 2, stop, `${name}: the merged v2 speed stop`);
      }
    }
  });

  // ── 3. Condition 3: THE save's gate, in dry run ─────────────────────────
  await test("3. the draft's result IS the reception save's plan of the translated patch (accepted and refused)", () => {
    const drafts: Array<[unknown, Record<string, unknown>]> = [
      [{}, {}],
      [{ voiceId: "cedar" }, { voiceId: "cedar" }],
      [{ style: { speed: 4 } }, { pace: "very_fast" }],
      [{ voiceId: "cedar", style: { speed: 0 } }, { voiceId: "cedar", pace: "very_slow" }],
      // Refused by the save itself (not by the shape): an unknown voice, a wrong type.
      [{ voiceId: "no-such-voice-xyz" }, { voiceId: "no-such-voice-xyz" }],
      [{ voiceId: 42 }, { voiceId: 42 }],
    ];
    let refused = 0;
    for (const [profile, v1Patch] of drafts) {
      for (const [name, stored] of Object.entries(STORED)) {
        for (const actor of ["tenant", "admin"] as const) {
          const save = planReceptionVoiceV2Write({ storedVoiceConfig: stored, storedColumns: COLUMNS, v1Patch, actor });
          const draft = planReceptionDraft({ profile, storedVoiceConfig: stored, storedColumns: COLUMNS, actor });
          if (!save.ok) {
            refused++;
            assert.deepEqual(draft, save, `${name} ${actor} ${J(profile)}: the save's refusal verbatim`);
            assert.ok(save.status === 400 || save.status === 403);
          } else {
            assert.ok(draft.ok, `${name} ${actor} ${J(profile)}: ${J(draft)}`);
            assert.equal(J(draft.voiceConfig), J(save.voiceConfig), `${name} ${actor}: the voice the save would store`);
            assert.equal(J(draft.columns), J(save.columns), `${name} ${actor}: the columns the save would write`);
          }
        }
      }
    }
    assert.ok(refused >= 4, `refusal cases seen (${refused})`);
  });
  await test("3. a vox-shape draft with only voiceId → the same session voice as the equivalent v1 patch", () => {
    for (const [name, stored] of Object.entries(STORED)) {
      const row = { ...COLUMNS, voiceConfig: stored };
      const viaDraft = receptionDraftSessionRow({ connectorId: null, scope: RECEPTION_DRAFT_SCOPE, profile: { voiceId: "cedar" } }, "reception", row, "user");
      const save = planReceptionVoiceV2Write({ storedVoiceConfig: stored, storedColumns: COLUMNS, v1Patch: { voiceId: "cedar" }, actor: "tenant" });
      assert.ok(viaDraft && save.ok, name);
      const viaPatch = { ...row, ...save.columns, voiceConfig: save.voiceConfig };
      assert.equal(J(viaDraft), J(viaPatch), `${name}: the same row`);
      const served = inboundTodayVoice({ ...viaDraft, primaryLanguage: "fr" }, null);
      assert.equal(J(served), J(inboundTodayVoice({ ...viaPatch, primaryLanguage: "fr" }, null)), `${name}: the same served voice`);
      assert.equal(served.voiceId, "cedar", `${name}: the draft's voice is served`);
    }
  });

  // ── 4. The token handler ────────────────────────────────────────────────
  type World = { deps: LiveTestDeps; log: string[]; mintInputs: unknown[]; draftInputs: Array<{ userId: string; profile: Record<string, unknown>; ttlSec: number }> };
  const world = (opts: { draftDeps?: boolean; storedVoiceConfig?: unknown; voiceProfile?: unknown; role?: string } = {}): World => {
    const log: string[] = [];
    const mintInputs: unknown[] = [];
    const draftInputs: World["draftInputs"] = [];
    const deps: LiveTestDeps = {
      session: async () => ({ userId: TENANT, email: "owner@example.com" }),
      configured: () => true,
      resolveScope: async (me) => ({ userId: me }),
      outboundGate: async () => null,
      accountRefusal: async () => null,
      claim: async () => {
        log.push("claim");
        return { ok: true };
      },
      findOutboundAgent: async () => null,
      mint: async (input) => {
        log.push("mint");
        mintInputs.push(input);
        // Fixed room / identity so two worlds' responses compare byte for byte.
        return { url: DUMMY.url, token: "mock-token", roomName: "livetest-mock", identity: "web-mock" };
      },
      maxSeconds: async () => 1800,
      logLimiterError: async () => {},
    };
    if (opts.draftDeps !== false) {
      deps.receptionDraftRow = async () => {
        log.push("row");
        return { voiceConfig: opts.storedVoiceConfig ?? V2_TONED, columns: { ...COLUMNS, voiceProfile: opts.voiceProfile ?? null }, role: opts.role ?? "user" };
      };
      deps.mintReceptionDraft = async (input) => {
        log.push("mintDraft");
        draftInputs.push(input);
        return mintReceptionDraftToken(DUMMY, input);
      };
    }
    return { deps, log, mintInputs, draftInputs };
  };
  const post = async (w: World, body?: unknown) => {
    const req = new NextRequest("http://localhost/api/live-test/token", { method: "POST", ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const res = await handleLiveTestToken(req, w.deps);
    return { status: res.status, text: await res.text() };
  };

  await test("4. condition 1: no profile → the response and the mint input are today's; the draft deps are never called", async () => {
    for (const body of [undefined, {}, { asUserId: TENANT }]) {
      const today = world({ draftDeps: false });
      const after = world();
      const a = await post(today, body);
      const b = await post(after, body);
      assert.equal(b.status, 200);
      assert.equal(b.text, a.text, `${J(body)}: the response byte for byte`);
      assert.equal(b.text, J({ url: DUMMY.url, token: "mock-token", roomName: "livetest-mock", identity: "web-mock", maxSeconds: 1800 }));
      assert.deepEqual(after.mintInputs, [{ userId: TENANT, email: "owner@example.com", testAgentId: null }]);
      assert.deepEqual(after.log, ["claim", "mint"], "no draft read, no draft mint");
    }
    // The today's token itself (mintLiveTestToken is untouched): metadata { source: "web", userId }.
    const t = await mintLiveTestToken(DUMMY, { userId: TENANT, email: null, testAgentId: null });
    assert.equal(claims(t.token).metadata, J({ source: "web", userId: TENANT }));
  });

  await test("4. a draft → the voice_test token: exact metadata (scope + plain-object profile, no connectorId), TTL = cap + margin, maxSeconds = cap", async () => {
    for (const [profile, signed] of [
      [{ voiceId: "cedar", style: { speed: 3 } }, { voiceId: "cedar", style: { speed: 3 } }],
      [{ style: { speed: 0 } }, { style: { speed: 0 } }],
      // An empty draft still signs a plain-object profile with the scope (the worker's rule).
      [{}, {}],
    ] as const) {
      for (const [voiceProfile, cap] of [
        [null, liveTestMaxSeconds(null)],
        [{ maxDurationMin: 5 }, liveTestMaxSeconds({ maxDurationMin: 5 })],
      ] as const) {
        const w = world({ voiceProfile });
        // One frozen clock for the whole mint: exp and nbf come from the same instant.
        const r = await withClock([FROZEN], () => post(w, { profile }));
        assert.equal(r.status, 200, r.text);
        const json = JSON.parse(r.text) as Record<string, unknown>;
        assert.deepEqual(Object.keys(json), ["url", "token", "roomName", "identity", "maxSeconds"]);
        assert.equal(json.maxSeconds, cap, "maxSeconds = the account's cap");
        const c = claims(String(json.token));
        const meta = J({ source: "voice_test", userId: TENANT, scope: "reception", profile: signed });
        assert.equal(c.metadata, meta, "the participant metadata, exactly");
        const dispatch = (c.roomConfig as { agents: Array<{ metadata: string }> }).agents[0];
        assert.equal(dispatch.metadata, meta, "the agent dispatch metadata, exactly");
        const m = JSON.parse(String(c.metadata)) as Record<string, unknown>;
        assert.ok(!("connectorId" in m));
        assert.ok(m.profile && typeof m.profile === "object" && !Array.isArray(m.profile), "always a plain-object profile");
        assert.equal(Number(c.exp) - Number(c.nbf), cap + VOICE_TEST_JOIN_MARGIN_SEC, "TTL = the cap + the join margin");
        assert.deepEqual(w.log, ["row", "claim", "mintDraft"], "today's mint never called");
        assert.equal(w.draftInputs[0].ttlSec, cap + VOICE_TEST_JOIN_MARGIN_SEC);
        assert.ok((c.video as { canPublishData: boolean }).canPublishData === false);
      }
    }
  });

  await test("4. a refused draft → the save's status / body; nothing counted, nothing signed", async () => {
    for (const profile of [{ voiceId: "no-such-voice-xyz" }, { style: { warmth: 3 } }, { language: { preferred: "fr" } }, { engine: "openai" }, null, "cedar"]) {
      const w = world();
      const r = await post(w, { profile });
      const expected = planReceptionDraft({ profile, storedVoiceConfig: V2_TONED, storedColumns: COLUMNS, actor: "tenant" });
      assert.ok(!expected.ok);
      assert.equal(r.status, expected.status, J(profile));
      // The response = the save's status + code, its fields as schema paths only (policy.ts draftRefusal).
      assert.equal(r.text, J(draftRefusal(expected.body)), J(profile));
      assert.deepEqual(w.log, ["row"], `${J(profile)}: not counted, not signed`);
    }
    const w = world();
    const both = await post(w, { profile: { voiceId: "cedar" }, agentId: CONNECTOR });
    assert.equal(both.status, 400);
    assert.deepEqual(JSON.parse(both.text), { error: "invalid_voice_config", fields: ["profile"] });
    assert.deepEqual(w.log, []);
  });

  // ── 5. The voiceTest param's scope ──────────────────────────────────────
  await test("5. the worker's encoding { profile, scope } decodes; scope is a closed enum; other markers keep today's shape", () => {
    // The worker's exact param (scope LAST).
    assert.deepEqual(parseVoiceTestParam(b64({ profile: { voiceId: "cedar", style: { speed: 3 } }, scope: "reception" })), {
      connectorId: null,
      profile: { voiceId: "cedar", style: { speed: 3 } },
      scope: "reception",
    });
    assert.deepEqual(parseVoiceTestParam(b64({ profile: {}, scope: "reception" })), { connectorId: null, profile: {}, scope: "reception" });
    for (const bad of [
      { profile: {}, scope: "Reception" },
      { profile: {}, scope: "connector" },
      { profile: {}, scope: null },
      { profile: {}, scope: ["reception"] },
      { connectorId: CONNECTOR, profile: {}, scope: "reception" },
      { scope: "reception" },
    ]) {
      assert.equal(parseVoiceTestParam(b64(bad)), null, J(bad));
    }
    // Today's markers: no `scope` key added.
    const connectorMarker = parseVoiceTestParam(b64({ connectorId: CONNECTOR, profile: { style: { speed: 3 } } }));
    assert.equal(J(connectorMarker), J({ connectorId: CONNECTOR, profile: { style: { speed: 3 } } }));
    assert.equal(J(parseVoiceTestParam(b64({ profile: { voiceId: "cedar" } }))), J({ connectorId: null, profile: { voiceId: "cedar" } }));
  });

  // ── 6. Condition 4: THAT session only ───────────────────────────────────
  await test("6. two concurrent sessions on one account: the draft test gets the draft voice, the real call the STORED one", async () => {
    for (const [name, stored] of Object.entries(STORED)) {
      const row = { ...COLUMNS, voiceConfig: stored, primaryLanguage: "fr", userId: TENANT };
      const before = J(row);
      const marker = parseVoiceTestParam(b64({ profile: { voiceId: "cedar", style: { speed: 4 } }, scope: "reception" }));
      const real = parseVoiceTestParam(null);
      const session = async (m: typeof marker) => {
        const r = receptionDraftSessionRow(m, "reception", row, "user");
        return inboundTodayVoice(r ?? row, null);
      };
      const [testVoice, realVoice] = await Promise.all([session(marker), session(real)]);
      const storedVoice = inboundTodayVoice(row, null);
      assert.equal(J(realVoice), J(storedVoice), `${name}: the real call → the stored voice`);
      assert.equal(testVoice.voiceId, "cedar", `${name}: the test → the draft's voice`);
      assert.equal(testVoice.pace, "very_fast", `${name}: the test → the draft's pace`);
      assert.notEqual(J(testVoice), J(storedVoice));
      assert.equal(J(row), before, `${name}: the stored row is never mutated`);
      // The legacy route kind serves it too (an account without connectors).
      assert.ok(receptionDraftSessionRow(marker, "legacy", row, "user"));
      // Never on a connector route, never without the scope, never a refused draft.
      assert.equal(receptionDraftSessionRow(marker, "connector", row, "user"), null);
      assert.equal(receptionDraftSessionRow(marker && { connectorId: marker.connectorId, profile: marker.profile }, "reception", row, "user"), null);
      assert.equal(receptionDraftSessionRow({ connectorId: CONNECTOR, scope: "reception", profile: { voiceId: "cedar" } }, "reception", row, "user"), null);
      assert.equal(receptionDraftSessionRow({ connectorId: null, scope: "reception", profile: { style: { warmth: 3 } } }, "reception", row, "user"), null);
      assert.equal(receptionDraftSessionRow({ connectorId: null, scope: "reception", profile: { voiceId: "no-such-voice-xyz" } }, "reception", row, "user"), null);
      assert.equal(receptionDraftSessionRow(null, "reception", row, "user"), null, "no marker → null (the code serves tenant.config itself)");
    }
  });

  console.log("ALL LIVE-TEST RECEPTION DRAFT TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

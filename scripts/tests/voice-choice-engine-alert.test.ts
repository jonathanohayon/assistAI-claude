// The voice picker / opener engine-decision alert is STATE-BASED (the 24-hour
// rule), lib/voice/choice-engine-alert.ts through callVoiceForChoice:
//   0. PROBE: a failing decision IS captured by the test's alert sink (the
//      sensor sees a presence before any "no alert" is asserted);
//   1. it keeps failing for 30 h of reads (every 5 min) → nothing more than
//      ONE daily reminder at +24 h, worded per reader, never an error message;
//   2. a success → ONE « OK again », the state cleared; further successes and
//      the next hour → nothing; a new failure → a NEW « failed »;
//   3. a send that doesn't go out (quiet hours: the sink returns false) keeps
//      the state as it was: the next read retries;
//   4. the success path reads the state at most once an hour per account
//      (the opener runs on every call), unless this process saw a failure;
//   5. fail-open: a state read failure on a failure → the previous alert
//      (24 h ledger window); on a success → nothing; nothing ever throws.
// Mock data only: an in-memory state store, a simulated clock, no DB, no network.

import assert from "node:assert/strict";

import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import type { EngineForCall } from "../../lib/engine-override";
import { callVoiceForChoice, choiceEngineDeps, type ChoiceAccountRow } from "../../lib/voice/choice-load";
import {
  DAY_MS,
  resetVoiceChoiceOkMemo,
  voiceChoiceEngineFailedAlertKey,
  type VoiceChoiceFailState,
  type VoiceChoiceStateStore,
} from "../../lib/voice/choice-engine-alert";

globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const HOUR = 3_600_000;
const NO_OVERRIDE: EngineForCall = { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" };
const T0 = Date.parse("2026-12-09T10:00:00Z");

function account(userId: string): ChoiceAccountRow {
  return {
    userId,
    voice: "marin",
    model: "gpt-realtime-2",
    speed: 1,
    realtimeProvider: null,
    voiceProfile: null,
    noiseReductionLevel: null,
    primaryLanguage: "fr",
    voiceConfig: null,
  };
}

type Sent = { key: string; subject: string; body: string; dedupMs: number; severity?: string };

async function main() {
  const saved = { ...choiceEngineDeps };
  const sent: Sent[] = [];
  const states = new Map<string, VoiceChoiceFailState>();
  let reads = 0;
  let readThrows = false;
  let deliver = true;
  let now = T0;
  let failing = true;
  const SECRET = "+15559990000 secret-detail";
  const store: VoiceChoiceStateStore = {
    read: async (u) => {
      reads++;
      if (readThrows) throw new Error(SECRET);
      return states.get(u) ?? null;
    },
    write: async (u, st) => void states.set(u, st),
    clear: async (u) => void states.delete(u),
  };
  const warn = console.warn;
  const logs: string[] = [];
  console.warn = (...a: unknown[]) => void logs.push(a.join(" "));
  try {
    choiceEngineDeps.decide = async () => {
      if (failing) throw new TypeError(SECRET);
      return { decision: NO_OVERRIDE };
    };
    choiceEngineDeps.languages = async () => structuredClone(DEFAULT_ENGINE_LANGUAGES);
    choiceEngineDeps.alert = async (a) => {
      if (!deliver) return false;
      sent.push({ ...a });
      return true;
    };
    choiceEngineDeps.state = store;
    choiceEngineDeps.now = () => now;
    resetVoiceChoiceOkMemo();
    const A = account("acc-a");

    // ── 0. Probe ───────────────────────────────────────────────────────
    assert.equal(await callVoiceForChoice(A, null), null);
    assert.equal(sent.length, 1, "probe: the sink captures the first failure");
    assert.deepEqual(
      { key: sent[0].key, subject: sent[0].subject, severity: sent[0].severity, dedupMs: sent[0].dedupMs },
      { key: voiceChoiceEngineFailedAlertKey("acc-a"), subject: "Voice picker engine decision failed", severity: "warning", dedupMs: HOUR },
    );
    assert.deepEqual(states.get("acc-a"), { failingSince: T0, lastAlertAt: T0 }, "the announced state is stored");
    console.log("ok: 0. probe: a failing decision → ONE « failed » alert in the sink, the state stored");

    // ── 1. 30 h of failing reads, both readers ─────────────────────────
    sent.length = 0;
    for (let t = 5 * 60_000; t <= 30 * HOUR; t += 5 * 60_000) {
      now = T0 + t;
      assert.equal(await callVoiceForChoice(A, null, null, t % (10 * 60_000) === 0 ? "opener" : "voice picker"), null);
    }
    assert.equal(sent.length, 1, "30 h of failing reads → ONE reminder, no alert per read");
    assert.equal(sent[0].key, `voice_choice_engine_failed_reminder:acc-a:2026-12-10`);
    assert.equal(sent[0].subject, "Opener engine decision still failing since 2026-12-09 10:00 UTC", "the reader's wording at +24 h (an opener read)");
    assert.match(sent[0].body, /TypeError/);
    assert.equal(states.get("acc-a")!.lastAlertAt, T0 + DAY_MS);
    for (const s of [...sent, ...logs.map((l) => ({ subject: l, body: "" }))]) {
      assert.ok(!s.subject.includes("secret") && !s.body.includes("secret"), "never the error message");
    }
    console.log("ok: 1. 30 h failing (every 5 min, picker + opener) → ONE daily reminder in the reader's words; no message text");

    // ── 2. Recovery ────────────────────────────────────────────────────
    sent.length = 0;
    failing = false;
    now = T0 + 31 * HOUR;
    assert.ok(await callVoiceForChoice(A, null));
    assert.equal(sent.length, 1, "the first success → ONE « OK again »");
    assert.equal(sent[0].subject, "Voice picker engine decision OK again");
    assert.equal(sent[0].severity, "info");
    assert.equal(states.has("acc-a"), false, "the state is cleared");
    for (let i = 1; i <= 24; i++) {
      now = T0 + 31 * HOUR + i * 10 * 60_000;
      assert.ok(await callVoiceForChoice(A, null, null, "opener"));
    }
    assert.equal(sent.length, 1, "further successes → nothing");
    failing = true;
    now += 60_000;
    await callVoiceForChoice(A, null, null, "opener");
    assert.equal(sent.length, 2, "failing again → a NEW « failed »");
    assert.equal(sent[1].subject, "Opener engine decision failed");
    console.log("ok: 2. a success → ONE « OK again », state cleared; successes after → nothing; a new failure → a new « failed »");

    // ── 3. A send that doesn't go out keeps the state ──────────────────
    sent.length = 0;
    states.clear();
    resetVoiceChoiceOkMemo();
    const B = account("acc-b");
    deliver = false;
    now = T0 + 3 * DAY_MS;
    await callVoiceForChoice(B, null);
    assert.equal(states.has("acc-b"), false, "« failed » not delivered → nothing announced");
    deliver = true;
    now += 5 * 60_000;
    await callVoiceForChoice(B, null);
    assert.equal(sent.length, 1, "the next failing read sends it");
    failing = false;
    deliver = false;
    now += 5 * 60_000;
    await callVoiceForChoice(B, null);
    assert.ok(states.has("acc-b"), "« OK again » not delivered → the state stays");
    deliver = true;
    now += 5 * 60_000;
    await callVoiceForChoice(B, null);
    assert.equal(sent.length, 2, "the next success sends « OK again »");
    assert.equal(states.has("acc-b"), false);
    console.log("ok: 3. an undelivered send (quiet hours) keeps the state: the next read retries");

    // ── 4. The success path's reads ────────────────────────────────────
    resetVoiceChoiceOkMemo();
    const C = account("acc-c");
    reads = 0;
    now = T0 + 5 * DAY_MS;
    for (let i = 0; i < 12; i++) {
      now += 5 * 60_000;
      await callVoiceForChoice(C, null, null, "opener");
    }
    assert.equal(reads, 1, "12 successes in an hour → ONE state read");
    now += HOUR;
    await callVoiceForChoice(C, null, null, "opener");
    assert.equal(reads, 2, "an hour later → one more read (another process's failure is seen)");
    // Another process announced a failure: recovered within the hour.
    states.set("acc-c", { failingSince: now, lastAlertAt: now });
    sent.length = 0;
    now += HOUR;
    await callVoiceForChoice(C, null, null, "opener");
    assert.equal(sent.length, 1, "another process's failure → « OK again » within the hour");
    console.log("ok: 4. success path: ≤ 1 state read per account per hour; another process's failure recovered within the hour");

    // ── 5. Fail-open ───────────────────────────────────────────────────
    sent.length = 0;
    states.clear();
    readThrows = true;
    failing = true;
    now += HOUR;
    assert.equal(await callVoiceForChoice(C, null), null);
    assert.equal(sent.length, 1, "state unreadable on a failure → the previous alert");
    assert.deepEqual([sent[0].key, sent[0].dedupMs], [voiceChoiceEngineFailedAlertKey("acc-c"), DAY_MS]);
    failing = false;
    resetVoiceChoiceOkMemo();
    assert.ok(await callVoiceForChoice(C, null), "state unreadable on a success → the voice, no throw");
    assert.equal(sent.length, 1, "… and no alert");
    readThrows = false;
    choiceEngineDeps.alert = async () => {
      throw new Error(SECRET);
    };
    failing = true;
    assert.equal(await callVoiceForChoice(C, null), null, "the alert throwing is swallowed");
    choiceEngineDeps.state = {
      read: async () => null,
      write: async () => {
        throw new Error(SECRET);
      },
      clear: async () => {
        throw new Error(SECRET);
      },
    };
    choiceEngineDeps.alert = async () => true;
    assert.equal(await callVoiceForChoice(C, null), null, "a state write failure is swallowed");
    for (const l of logs) assert.ok(!l.includes("secret"), "logs carry the class only");
    console.log("ok: 5. fail-open: unreadable state → the previous alert (failure) / nothing (success); alert + write throws swallowed");
  } finally {
    console.warn = warn;
    Object.assign(choiceEngineDeps, saved);
    resetVoiceChoiceOkMemo();
  }
  console.log("voice-choice-engine-alert: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

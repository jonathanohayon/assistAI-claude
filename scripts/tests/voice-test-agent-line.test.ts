// The mic test's « your agent » line, end to end without a provider or a network:
//   worker message { type: "test_agent", answered, failed } → mic-room-core → vox-test → the session's onAgentCount →
//   the card's sentence (fr / en / he).
//   1. the message: two whole numbers only, anything else is ignored or dropped;
//   2. the session: totals, replay, no message (an older worker), after stop;
//   3. the sentences, singular included; « not asked » only once the test has ended;
//   4. the card: the line, its place, its absence.
import assert from "node:assert/strict";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { joinMicRoom, parseMicAgentCount, type MicRoomSdk } from "../../components/vox/mic-room-core";
import type { LiveMicDeps } from "../../components/vox/mic-transport";
import { TEST_START_PATH } from "../../lib/live-test/ask-agent";
import { createVoxStartTest } from "../../components/voice-module-adapters/vox-test";
import { testAgentText } from "../../components/voice-module/notes";
import { TestCardView } from "../../components/voice-module/TestCard";
import type { VoiceTestAgentCount } from "../../components/voice-module/types";

globalThis.fetch = (async () => {
  throw new Error("network attempt in a unit test");
}) as typeof fetch;

const ok = (m: string) => console.log(`  ok - ${m}`);
const enc = (x: unknown) => new TextEncoder().encode(typeof x === "string" ? x : JSON.stringify(x));
const msg = (answered: unknown, failed: unknown, more: object = {}) => enc({ type: "test_agent", answered, failed, ...more });

/** A test session on the real adapter and room step, over a fake room. */
async function run() {
  const handlers = new Map<string, (x: unknown) => void>();
  class Room {
    localParticipant = { setMicrophoneEnabled: async () => undefined };
    on(e: string, fn: (x: unknown) => void) {
      handlers.set(e, fn);
      return this;
    }
    async connect() {}
    async disconnect() {}
  }
  const sdk = {
    Room,
    RoomEvent: { TrackSubscribed: "track", Disconnected: "gone", DataReceived: "data" },
    Track: { Kind: { Audio: "audio" } },
  } as unknown as MicRoomSdk;
  const deps: LiveMicDeps = {
    fetch: (async (url: unknown) => (url === TEST_START_PATH ? new Response(null, { status: 204 }) : Response.json({ url: "wss://mock", token: "mock", roomName: "r", identity: "i", start: "mock-permit", maxSeconds: 120 }))) as typeof fetch,
    getUserMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
    loadRoom: async () => (t, l) => joinMicRoom(sdk, t, l, { meter: () => ({ level: () => 0, stop: () => {} }), setInterval: () => 1, clearInterval: () => {} }),
  };
  const session = await createVoxStartTest({ connectorId: "conn-example", profile: {} }, deps)();
  const got: VoiceTestAgentCount[] = [];
  const lines: string[] = [];
  session.onAgentCount!((c) => got.push(c));
  session.onLine((l) => lines.push(l.text));
  return { session, got, lines, data: (x: unknown) => handlers.get("data")!(x) };
}

async function main() {
  // 1. The message.
  assert.deepEqual(parseMicAgentCount(msg(2, 1)), { answered: 2, failed: 1 }, "presence");
  assert.deepEqual(parseMicAgentCount(msg(2, 1, { text: "mock words", url: "https://mock.example" })), { answered: 2, failed: 1 }, "any other key is dropped");
  const bad = [msg("2", 1), msg(2, null), msg(-1, 0), msg(1.5, 0), msg(1e300, 0), enc({ type: "test_agent" }), enc({ type: "transcript", answered: 1, failed: 0 }), enc("{"), enc(null), "text", enc(" ".repeat(20_000))];
  for (const p of bad) assert.equal(parseMicAgentCount(p), null);
  ok("two whole numbers only: words are dropped, malformed data is ignored");

  // 2. The session.
  {
    const s = await run();
    s.data(enc({ type: "transcript", role: "assistant", text: "Bonjour" }));
    assert.deepEqual([s.got, s.lines], [[], ["Bonjour"]], "no message (an older worker): no count, the test as today");
    s.data(msg(0, 0));
    s.data(msg(1, 0));
    for (const p of bad) s.data(p);
    assert.deepEqual(s.got, [{ answered: 0, failed: 0 }, { answered: 1, failed: 0 }]);
    assert.deepEqual(s.lines, ["Bonjour"], "never a conversation line");
    const late: VoiceTestAgentCount[] = [];
    s.session.onAgentCount!((c) => late.push(c));
    assert.deepEqual(late, [{ answered: 1, failed: 0 }], "the last totals are replayed to a card that subscribes later");
    s.session.stop();
    s.data(msg(2, 0));
    assert.equal(s.got.length, 2, "nothing after stop");
    ok("the totals reach the session; no message, malformed data, after stop: nothing");
  }

  // 3. The sentences.
  const say = (l: "fr" | "en" | "he", answered: number, failed: number, over = true) => testAgentText(l, { answered, failed }, over);
  const table: Array<[number, number, string, string]> = [
    [0, 0, "Votre agent n'a pas été interrogé.", "Your agent was not asked anything."],
    [1, 0, "Votre agent a répondu à 1 question.", "Your agent answered 1 question."],
    [3, 0, "Votre agent a répondu à 3 questions.", "Your agent answered 3 questions."],
    [0, 1, "Votre agent n'a pas répondu.", "Your agent did not answer."],
    [0, 4, "Votre agent n'a pas répondu.", "Your agent did not answer."],
    [1, 1, "Votre agent a répondu à 1 question sur 2.", "Your agent answered 1 of 2 questions."],
    [2, 1, "Votre agent a répondu à 2 questions sur 3.", "Your agent answered 2 of 3 questions."],
  ];
  for (const [a, f, fr, en] of table) {
    assert.equal(say("fr", a, f), fr);
    assert.equal(say("en", a, f), en);
    const he = say("he", a, f)!;
    assert.ok(/[\u05d0-\u05ea]/.test(he) && !he.includes("{"), he);
  }
  assert.equal(new Set(table.map(([a, f]) => say("he", a, f))).size, 6, "he: six different sentences");
  for (const l of ["fr", "en", "he"] as const) {
    assert.equal(say(l, 0, 0, false), null, "« not asked » waits for the end");
    assert.equal(say(l, 2, 1, false), say(l, 2, 1, true), "the others show live");
  }
  ok("the four sentences, singular included, in fr / en / he; « not asked » only at the end");

  // 4. The card.
  const model = { lines: [], failure: null, remainingMs: null, start: () => {}, stop: () => {}, canMute: false, muted: false, toggleMute: () => {} };
  const card = (phase: "idle" | "connecting" | "live" | "ended" | "error", agentCount: VoiceTestAgentCount | null) =>
    renderToStaticMarkup(createElement(TestCardView, { locale: "fr", model: { ...model, phase, agentCount } }));
  const shown = (h: string) => /<p role="status" data-vm-test-agent="true"[^>]*>([^<]*)<\/p>/.exec(h)?.[1]?.replace(/&#x27;/g, "'") ?? null;
  const none = { answered: 0, failed: 0 };
  const three = { answered: 3, failed: 0 };
  assert.equal(shown(card("live", three)), "Votre agent a répondu à 3 questions.");
  assert.equal(shown(card("ended", three)), "Votre agent a répondu à 3 questions.", "kept after the test");
  assert.equal(shown(card("ended", none)), "Votre agent n'a pas été interrogé.");
  assert.equal(shown(card("error", none)), "Votre agent n'a pas été interrogé.", "a dropped test too");
  for (const h of [card("live", none), card("ended", null), card("live", null), card("idle", three), card("connecting", three)]) assert.ok(!h.includes("data-vm-test-agent"), "no line");
  const h = card("ended", three);
  assert.ok(h.indexOf("data-vm-test-caption") < h.indexOf("data-vm-test-agent") && h.indexOf("data-vm-test-agent") < h.indexOf("data-vm-test-box"), "between the button and the conversation");
  ok("the line live and after the test; no message → no line");
  console.log("voice-test-agent-line: all ok");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

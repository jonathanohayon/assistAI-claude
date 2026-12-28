// The mic test's « {engine} did not start » line, end to end without a provider or a network:
//   worker message { type: "test_engine", requested, engine } → mic-room-core → vox-test (the names of the route's own
//   200) → the session's onOtherEngine → the card's line (fr / en / he).
//   1. the server's names: only while the engine choice is on, GPT-Live only while it is served, no version;
//   2. the route's 200 carries them, or keeps today's keys;
//   3. a GPT-Live start, a fallback, no message (an older worker), no names, an unknown code, malformed data, after stop;
//   4. the line's words, its wrapper, and its absence.
import assert from "node:assert/strict";

import { TEST_START_PATH } from "../../lib/live-test/ask-agent";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { joinMicRoom, parseMicEngine, type MicRoomSdk } from "../../components/vox/mic-room-core";
import type { LiveMicDeps } from "../../components/vox/mic-transport";
import { createVoxStartTest, engineNamesFromBody } from "../../components/voice-module-adapters/vox-test";
import { TestCardView } from "../../components/voice-module/TestCard";
import type { VoiceTestOtherEngine } from "../../components/voice-module/types";
import { testEngineNames } from "../../lib/voice/test-engine-names";
import { hits } from "../tenant-bundle-match.mjs";

globalThis.fetch = (async () => {
  throw new Error("network attempt in a unit test");
}) as typeof fetch;

const ok = (m: string) => console.log(`  ok - ${m}`);
const enc = (x: unknown) => new TextEncoder().encode(typeof x === "string" ? x : JSON.stringify(x));
const ON = { VOX_ENGINE_CHOICE: "on", GPT_LIVE_SERVED: "on" };
const NAMES = testEngineNames(ON)!;

/** A test session on the real adapter and room step, over a fake room. */
async function run(body: object) {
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
    fetch: (async (url: unknown) => (url === TEST_START_PATH ? new Response(null, { status: 204 }) : Response.json({ url: "wss://mock", token: "mock", roomName: "r", identity: "i", start: "mock-permit", maxSeconds: 120, ...body }))) as typeof fetch,
    getUserMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
    loadRoom: async () => (t, l) => joinMicRoom(sdk, t, l, { meter: () => ({ level: () => 0, stop: () => {} }), setInterval: () => 1, clearInterval: () => {} }),
  };
  const session = await createVoxStartTest({ connectorId: "conn-example", profile: {} }, deps)();
  const got: VoiceTestOtherEngine[] = [];
  const lines: string[] = [];
  session.onOtherEngine!((n) => got.push(n));
  session.onLine((l) => lines.push(l.text));
  return { session, got, lines, data: (x: unknown) => handlers.get("data")!(x) };
}
const msg = (requested: unknown, engine: unknown) => enc({ type: "test_engine", requested, engine });

async function main() {
  // 1. The server's names.
  assert.deepEqual(NAMES, { openai: "OpenAI · GPT Realtime", gemini: NAMES.gemini, xai: "xAI · Grok Voice", openai_live: "OpenAI · GPT-Live" });
  assert.ok(NAMES.gemini, "every engine a test can run on has a name");
  assert.ok(!("openai_live" in testEngineNames({ VOX_ENGINE_CHOICE: "on" })!), "GPT-Live not served → not named");
  assert.equal(testEngineNames({ GPT_LIVE_SERVED: "on" }), null, "engine choice off → no names");
  ok("the server names each engine without its version, only while the engine choice is on");

  // 2. The body reader.
  assert.equal(engineNamesFromBody({ maxSeconds: 120 }).size, 0);
  for (const bad of [null, "x", { engineNames: null }, { engineNames: ["a"] }, { engineNames: { a: 1, b: " " } }]) assert.equal(engineNamesFromBody(bad).size, 0);
  assert.equal(engineNamesFromBody({ engineNames: { a: "A" } }).get("toString"), undefined, "no inherited key");
  ok("a 200 without names, or with malformed ones → none");

  // 3. The message → the session.
  {
    const s = await run({ engineNames: NAMES });
    s.data(msg("openai_live", "openai_live"));
    assert.deepEqual(s.got, [], "GPT-Live started: no line");
    s.data(msg("openai_live", "openai"));
    assert.deepEqual(s.got, [{ requested: "OpenAI · GPT-Live", used: "OpenAI · GPT Realtime" }], "a fallback: both names");
    const late: VoiceTestOtherEngine[] = [];
    s.session.onOtherEngine!((n) => late.push(n));
    assert.equal(late.length, 1, "replayed to a card that subscribes later");
    s.data(enc({ type: "transcript", role: "assistant", text: "Bonjour" }));
    assert.deepEqual(s.lines, ["Bonjour"], "the engine message is not a conversation line; the transcript still arrives");
    s.session.stop();
    s.data(msg("openai_live", "openai"));
    assert.equal(s.got.length, 1, "nothing after stop");
    ok("GPT-Live started → nothing; a fallback → both names, once");
  }
  {
    const older = await run({ engineNames: NAMES });
    older.data(enc({ type: "transcript", role: "assistant", text: "Bonjour" }));
    assert.deepEqual([older.got, older.lines], [[], ["Bonjour"]], "no message (an older worker): no line, the test as today");
    const unnamed = await run({});
    unnamed.data(msg("openai_live", "openai"));
    assert.deepEqual(unnamed.got, [], "no names from the server: no line");
    const odd = await run({ engineNames: NAMES });
    for (const p of [msg("openai_live", "other"), msg("toString", "openai"), msg("openai_live", 3), msg("<b>", "openai"), enc("{"), enc(null), "text"]) odd.data(p);
    assert.deepEqual([odd.got, odd.lines], [[], []], "an unknown code or malformed data: nothing");
    assert.equal(parseMicEngine(enc(" ".repeat(20_000))), null, "an oversized payload is not decoded");
    ok("no message, no names, an unknown code, malformed data → no line, the test goes on");
  }

  // 4. The card.
  const model = { phase: "live" as const, lines: [], failure: null, remainingMs: null, start: () => {}, stop: () => {}, canMute: false, muted: false, toggleMute: () => {} };
  const card = (locale: "fr" | "en" | "he", otherEngine: VoiceTestOtherEngine | null, phase: "live" | "ended" = "live") =>
    renderToStaticMarkup(createElement(TestCardView, { locale, model: { ...model, phase, otherEngine } }));
  const text = (html: string) => (/<p[^>]*data-vm-test-engine-swap[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'");
  const swap = { requested: NAMES.openai_live, used: NAMES.openai };
  assert.equal(text(card("fr", swap)), "OpenAI · GPT-Live n'a pas démarré\u202f: ce test utilise OpenAI · GPT Realtime.");
  assert.equal(text(card("en", swap)), "OpenAI · GPT-Live did not start: this test uses OpenAI · GPT Realtime.");
  const he = text(card("he", swap));
  assert.ok(/[\u05d0-\u05ea]/.test(he) && he.startsWith(swap.requested) && he.includes(swap.used) && !he.includes("{"), he);
  assert.ok(text(card("fr", swap, "ended")), "still there once the test has ended");
  for (const l of ["fr", "en", "he"] as const) {
    const html = card(l, swap);
    assert.match(html, /<div data-voice-engine-status="true"><p role="status"[^>]*data-vm-test-engine-swap/, "inside the wrapper the bundle guard cuts out");
    const none = card(l, null);
    assert.ok(!none.includes("data-vm-test-engine-swap") && !none.includes("data-voice-engine-status"), "no other engine → no line");
    assert.equal(hits(none).size, 0, "and no supplier word on the card");
  }
  ok("the line in fr / en / he, kept after the test, absent otherwise");
  console.log("voice-test-engine-line: all ok");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

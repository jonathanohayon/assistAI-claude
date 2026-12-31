// The live-test panel (reception's settings page, an outbound agent's page) says so when a test ends before the
// agent spoke: LiveTest.errors.unavailable, in an alert, in fr, en and he. Never after a conversation, after Stop,
// after a refused microphone (its own line) or a failed connection; gone when a new test starts.
// The REAL panel and the REAL room setup run here, over a fake room SDK and a fake token answer: no call, no network.
// Its width at 320 px: scripts/tests/browser/91-tile-open.browser.test.ts.
// Run with:  npx tsx scripts/tests/live-test-early-end.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";
import { createTranslator } from "next-intl";
import type { ReactElement, ReactNode } from "react";

import { createRuntime, settle } from "./fixtures/headless-hooks/hook-runtime";

const ROOT = join(__dirname, "..", "..");
const LOCALES = ["fr", "en", "he"] as const;
type Locale = (typeof LOCALES)[number];
const messages = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8"))])) as Record<Locale, { LiveTest: { errors: Record<string, string>; status: Record<string, string> } }>;
let locale: Locale = "fr";

// ── The fake room SDK ────────────────────────────────────────────────────
type Handler = (...args: unknown[]) => void;
let mic: () => Promise<unknown> = async () => {};
let connect: () => Promise<void> = async () => {};
class FakeRoom {
  static last: FakeRoom;
  private handlers: Record<string, Handler[]> = {};
  private open = false;
  localParticipant = { setMicrophoneEnabled: () => mic() };
  constructor() {
    FakeRoom.last = this;
  }
  on(event: string, fn: Handler) {
    (this.handlers[event] ??= []).push(fn);
  }
  emit(event: string, ...args: unknown[]) {
    for (const fn of this.handlers[event] ?? []) fn(...args);
  }
  async connect() {
    this.open = true;
    await connect();
  }
  /** As the SDK: every end is announced once, our own disconnect() included. */
  async disconnect() {
    this.end("client");
  }
  end(reason: string) {
    if (!this.open) return;
    this.open = false;
    this.emit("disconnected", reason);
  }
  say(role: "user" | "assistant", text = "Bonjour") {
    this.emit("data", new TextEncoder().encode(JSON.stringify({ type: "transcript", role, text })));
  }
}
const sdk = {
  Room: FakeRoom,
  RoomEvent: { TrackSubscribed: "track", DataReceived: "data", ActiveSpeakersChanged: "speakers", Disconnected: "disconnected" },
  Track: { Kind: { Audio: "audio" } },
  DisconnectReason: { ROOM_DELETED: "deleted", ROOM_CLOSED: "closed", PARTICIPANT_REMOVED: "removed" },
};
const intl = {
  useLocale: () => locale,
  useTranslations: (namespace: string) => createTranslator({ locale, messages: messages[locale] as never, namespace: namespace as never }),
};
const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown };
const load = M._load;
M._load = function (req, ...rest) {
  if (req === "livekit-client") return sdk;
  if (req === "next-intl" && String((rest[0] as { filename?: string })?.filename).includes("/components/")) return intl;
  return load.call(this, req, ...rest);
};
// The token; anything asked after it (the call for the agent) is a plain yes.
globalThis.fetch = (async (url: string) =>
  url === "/api/live-test/token" ? Response.json({ url: "wss://room.example.com", token: "mock", roomName: "r", identity: "i", start: "mock" }) : new Response(null, { status: 204 })) as typeof fetch;

// ── Reading what the panel rendered ──────────────────────────────────────
type El = ReactElement<Record<string, unknown> & { children?: ReactNode }>;
function walk(node: ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) for (const n of node) walk(n, out);
  else if (node && typeof node === "object" && "props" in node) {
    out.push(node as El);
    walk((node as El).props.children, out);
  }
  return out;
}
const text = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(text).join("") : typeof node === "string" ? node : node && typeof node === "object" && "props" in node ? text((node as El).props.children) : "";

async function main() {
  const { LiveTestPanelLK } = await import("../../components/LiveTestPanelLK");
  const open = (agentId?: string) => {
    mic = async () => {};
    connect = async () => {};
    const runtime = createRuntime(() => panel.render());
    const panel = runtime.mount(LiveTestPanelLK as (p: { dirty: boolean; agentId?: string }) => ReactNode, () => ({ dirty: false, agentId }));
    const all = () => walk(panel.result);
    return {
      /** The round button: start, or stop when live. */
      press: async () => {
        const button = all().find((e) => e.type === "button" && e.props["aria-label"]);
        assert.ok(button && !button.props.disabled, "the button can be pressed");
        (button.props.onClick as () => void)();
        await settle(5);
      },
      alert: () => {
        const found = all().filter((e) => e.props.role === "alert");
        assert.ok(found.length <= 1, "one line at most");
        return found.length ? text(found[0]) : null;
      },
      status: () => text(all().find((e) => e.type === "header")),
      unmount: () => panel.unmount(),
    };
  };
  const line = (key: string) => messages[locale].LiveTest.errors[key];
  const shows = (p: ReturnType<typeof open>, status: string) => assert.ok(p.status().endsWith(messages[locale].LiveTest.status[status]), `${locale}: the pill says ${status} (${p.status()})`);

  for (const l of LOCALES) {
    locale = l;
    for (const agentId of [undefined, "agent-mock"]) {
      const what = `${l} ${agentId ? "outbound agent" : "reception"}`;
      // Ends before the agent spoke, whatever closed the room; the person's own words don't count.
      for (const reason of ["deleted", "closed", "removed", "lost"]) {
        const p = open(agentId);
        await p.press();
        shows(p, "connected");
        assert.equal(p.alert(), null, `${what}: nothing said while live`);
        FakeRoom.last.say("user");
        FakeRoom.last.emit("speakers", [{ isLocal: true }]);
        FakeRoom.last.end(reason);
        await settle(5);
        assert.equal(p.alert(), line("unavailable"), `${what}, ${reason}: said`);
        shows(p, "error");
        // A new test: the line goes at once, and does not come back.
        await p.press();
        assert.equal(p.alert(), null, `${what}: gone when a new test starts`);
        shows(p, "connected");
        p.unmount();
      }

      // The agent spoke (its words, or its voice alone): a normal end.
      for (const speak of [() => FakeRoom.last.say("assistant"), () => FakeRoom.last.emit("speakers", [{ isLocal: false }])]) {
        const p = open(agentId);
        await p.press();
        speak();
        FakeRoom.last.end("deleted");
        await settle(5);
        assert.equal(p.alert(), null, `${what}: nothing after a conversation`);
        shows(p, "idle");
        p.unmount();
      }

      // Stop, before the agent spoke.
      const stopped = open(agentId);
      await stopped.press();
      await stopped.press();
      assert.equal(stopped.alert(), null, `${what}: nothing after Stop`);
      shows(stopped, "idle");
      stopped.unmount();

      // A refused microphone keeps its own line, also when the room closed while the browser was asking.
      for (const closedMeanwhile of [false, true]) {
        const p = open(agentId);
        mic = async () => {
          if (closedMeanwhile) FakeRoom.last.end("deleted");
          throw Object.assign(new Error("mock"), { name: "NotAllowedError" });
        };
        await p.press();
        assert.equal(p.alert(), line("connectFailed"), `${what}: a refused microphone keeps its line (closed meanwhile: ${closedMeanwhile})`);
        p.unmount();
      }

      // The room closed while the microphone was opening: said, and never « live » on a closed room.
      for (const fails of [false, true]) {
        const p = open(agentId);
        mic = async () => {
          FakeRoom.last.end("deleted");
          if (fails) throw new Error("mock: the room is closed");
        };
        await p.press();
        assert.equal(p.alert(), line("unavailable"), `${what}: closed while the microphone opened (failed after: ${fails})`);
        shows(p, "error");
        p.unmount();
      }

      // The agent spoke, then the room closed, all while the microphone was opening: a normal end, not « live ».
      const quick = open(agentId);
      mic = async () => {
        FakeRoom.last.say("assistant");
        FakeRoom.last.end("deleted");
      };
      await quick.press();
      assert.equal(quick.alert(), null, `${what}: the agent had spoken`);
      shows(quick, "idle");
      quick.unmount();

      // Never in the room: a failed connection keeps its own line.
      const failed = open(agentId);
      connect = async () => {
        FakeRoom.last.end("lost");
        throw new Error("mock");
      };
      await failed.press();
      assert.equal(failed.alert(), line("connectFailed"), `${what}: a failed connection keeps its line`);
      failed.unmount();
    }
    console.log(`ok: ${l}: said only when the test ended before the agent spoke`);
  }
  console.log("ALL LIVE-TEST EARLY-END TESTS PASSED");
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});

// TEST ONLY: a fake mic-test transport for the browser harness (run-browser-suites.mjs --voice-fake). It is reached
// ONLY through ./test-fake-gate.ts, whose constant is false in this tree, so it is absent from every real build
// (scripts/check-voice-fake-absent.mjs scans for FAKE_MARKER). It never opens a room, a microphone or a request.
//
// The scenario is chosen by the browser test, read ONLY here, at each start: localStorage[FAKE_MARKER] (absent or
// unknown → "speaking"). Every scenario goes through the real adapters' phases (onPhase "mic", then "connecting"):
//   asking      stays on the browser's microphone prompt (never resolves);
//   speaking    live: limitMs = FAKE_LIMIT_MS (the countdown), metered, two lines, Tamara speaking;
//   limit       live, then "ended" { reason: "limit" };
//   remote      live, then "ended" (the other side closed it);
//   lost        live, then "error" { reason: "connection_lost" } (metered: the minutes sentence);
//   other_engine speaking, on another engine than the one asked for: its two display names come from the test
//               (localStorage[FAKE_ENGINES_KEY], JSON { requested, used }): no engine is named here;
//   agent_not_asked / agent_answered / agent_partial  speaking, then ended after FAKE_END_AFTER_MS, with the customer's
//               agent's totals (FAKE_AGENT_COUNTS);
//   mic_refused the microphone refused (VoiceTestError "mic_refused": « Micro bloqué » + the browser's help).
// « stopped » is the card's own end: the test clicks stop on a live "speaking" session.
import { VoiceTestError } from "../voice-module/test-messages";
import type { VoiceModuleDraft, VoiceTestSession, VoiceTestStartOptions } from "../voice-module/types";
import { createSessionHub } from "./session-hub";

/** The fake's unique marker: the localStorage key, and what the build scan looks for. */
export const FAKE_MARKER = "VM_FAKE_TEST_TRANSPORT";
export const FAKE_SCENARIOS = ["asking", "speaking", "limit", "remote", "lost", "mic_refused", "other_engine", "agent_not_asked", "agent_answered", "agent_partial"] as const;
export type FakeScenario = (typeof FAKE_SCENARIOS)[number];
/** scenario other_engine: the two display names, JSON { requested, used }. */
export const FAKE_ENGINES_KEY = `${FAKE_MARKER}_ENGINES`;
/** The customer's agent's totals of the agent_* scenarios. */
export const FAKE_AGENT_COUNTS: Partial<Record<FakeScenario, { answered: number; failed: number }>> = {
  agent_not_asked: { answered: 0, failed: 0 },
  agent_answered: { answered: 3, failed: 0 },
  agent_partial: { answered: 1, failed: 1 },
};
/** The server limit the fake announces (2 min: the countdown reads 2:00 → 1:59 …). */
export const FAKE_LIMIT_MS = 120_000;
/** How long a scenario stays live before its end (ms): the card has subscribed by then. */
export const FAKE_END_AFTER_MS = 400;

/** Mock conversation lines, in the page's language. */
export const FAKE_LINES: Record<"fr" | "en" | "he", readonly { who: "agent" | "caller"; text: string }[]> = {
  fr: [
    { who: "agent", text: "Bonjour, ici Tamara. Comment puis-je vous aider ?" },
    { who: "caller", text: "Je voudrais prendre rendez-vous jeudi matin." },
  ],
  en: [
    { who: "agent", text: "Hello, this is Tamara. How can I help you?" },
    { who: "caller", text: "I'd like to book an appointment on Thursday morning." },
  ],
  he: [
    { who: "agent", text: "שלום, כאן Tamara. איך אפשר לעזור?" },
    { who: "caller", text: "אני רוצה לקבוע תור ליום חמישי בבוקר." },
  ],
};

export function readScenario(): FakeScenario {
  let v: string | null = null;
  try {
    v = globalThis.localStorage?.getItem(FAKE_MARKER) ?? null;
  } catch {
    v = null;
  }
  return (FAKE_SCENARIOS as readonly string[]).includes(v ?? "") ? (v as FakeScenario) : "speaking";
}

function pageLang(): "fr" | "en" | "he" {
  const l = typeof document !== "undefined" ? document.documentElement.lang.slice(0, 2) : "fr";
  return l === "he" || l === "en" ? l : "fr";
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** The fake startTest (same contract as the adapters' factories' result). `site` is only logged on the session. */
export async function fakeStartTest(site: "vox" | "reception", _draft?: VoiceModuleDraft, options?: VoiceTestStartOptions): Promise<VoiceTestSession> {
  const scenario = readScenario();
  options?.onPhase?.("mic");
  await tick();
  if (scenario === "asking") return new Promise<VoiceTestSession>(() => {});
  if (scenario === "mic_refused") throw new VoiceTestError("mic_refused");
  options?.onPhase?.("connecting");
  await tick();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const hub = createSessionHub(() => {
    if (timer) clearTimeout(timer);
  }, { metered: true });
  hub.setLimitMs(FAKE_LIMIT_MS);
  for (const l of FAKE_LINES[pageLang()]) hub.line(l);
  hub.speaking("agent");
  hub.state("live");
  if (scenario === "other_engine") hub.otherEngine(JSON.parse(globalThis.localStorage.getItem(FAKE_ENGINES_KEY) ?? "null"));
  const count = FAKE_AGENT_COUNTS[scenario];
  if (count) {
    hub.agentCount(count);
    timer = setTimeout(() => hub.state("ended"), FAKE_END_AFTER_MS);
  }
  if (scenario === "limit") timer = setTimeout(() => hub.state("ended", { reason: "limit" }), FAKE_END_AFTER_MS);
  else if (scenario === "remote") timer = setTimeout(() => hub.state("ended"), FAKE_END_AFTER_MS);
  else if (scenario === "lost") timer = setTimeout(() => hub.state("error", { reason: "connection_lost" }), FAKE_END_AFTER_MS);
  const session = hub.session;
  return {
    get limitMs() {
      return session.limitMs;
    },
    metered: session.metered,
    onLine: session.onLine,
    onState: session.onState,
    onSpeaking: session.onSpeaking,
    onOtherEngine: session.onOtherEngine,
    onAgentCount: session.onAgentCount,
    stop: session.stop,
    setMuted: () => {},
    // The marker rides on the session too, so a build that bundles this module always carries it.
    [FAKE_MARKER as string]: site,
  } as VoiceTestSession;
}

// The "Test" button's outcome → its message key under Vox: the ONE mapping
// the agent page (V5), the wizard (V6), the developer help (V10) and the
// landing's public tester (J3) use, so every screen shows the same sentence
// for the same reason. Client-safe. The sentences live in the shared
// top-level "testResult" namespace (J3 moved them out of "account": the
// landing ships them, and it ships no account string).
//
// V10 (VP decision): a pass shows THIS try's time, "Votre agent a répondu en
// 1,8 s sur cet essai." One test is one measurement, never a promise for
// calls. The time exists only client-side, after the visitor's own test: no
// server render ever holds one (the outcome only exists once the route has
// answered).
import { TEST_REASONS, type ConnectorRefusal, type TestOutcome, type TestState } from "@/lib/connectors/client/connector-requests";

import type { VoxLocale } from "./locales";

type FailedReason = Extract<TestOutcome, { kind: "failed" }>["reason"];

export type TestResultKey =
  | "testResult.ok"
  | "testResult.okTimed"
  | `testResult.${FailedReason}`
  | `account.agent.refused.${ConnectorRefusal}`
  | "account.agent.testWait";

export function testResultKey(o: TestOutcome): TestResultKey {
  if (o.kind === "ok") return o.ms === null ? "testResult.ok" : "testResult.okTimed";
  if (o.kind === "failed") return `testResult.${o.reason}`;
  return `account.agent.refused.${o.refused}`;
}

/**
 * A test's time as the screens write it: milliseconds ROUNDED UP to the next
 * 0.1 s with integer math (1800 → "1,8 s", 1801 → "1,9 s", 1 → "0,1 s"),
 * one decimal, FR comma / EN dot, a no-break space before "s". null for
 * anything that is not a non-negative safe integer (then no time is shown).
 */
export function formatTestSeconds(ms: unknown, locale: VoxLocale): string | null {
  if (typeof ms !== "number" || !Number.isSafeInteger(ms) || ms < 0) return null;
  const up = ms + 99;
  const tenths = (up - (up % 100)) / 100;
  return `${(tenths - (tenths % 10)) / 10}${locale === "fr" ? "," : "."}${tenths % 10}\u00a0s`;
}

/** A message key and its values: a timed pass's `seconds`, a rate limit's `minutes`. */
export type TestMessage = {
  key: TestResultKey | "testResult.testing" | "testResult.modeChanged" | PublicTestKey;
  values?: Record<string, string>;
  /** The sentence holds a <link> chunk: the sign-up page (the sample's own rate limit only). */
  signupLink?: true;
};

export function testResultMessage(o: TestOutcome, locale: VoxLocale): TestMessage {
  const seconds = o.kind === "ok" ? formatTestSeconds(o.ms, locale) : null;
  if (o.kind === "ok" && seconds !== null) return { key: "testResult.okTimed", values: { seconds } };
  if (o.kind === "ok") return { key: "testResult.ok" };
  if (o.kind === "refused" && o.retryMinutes !== undefined) return { key: "account.agent.testWait", values: { minutes: String(o.retryMinutes) } };
  return { key: testResultKey(o) };
}

/** What a screen's test line says for its state; null = nothing yet. */
export function testStateMessage(state: TestState, locale: VoxLocale): TestMessage | null {
  if (state === null) return null;
  if (state === "running") return { key: "testResult.testing" };
  if (state === "mode_changed") return { key: "testResult.modeChanged" };
  return testResultMessage(state, locale);
}

/** The example time of the help (V10): an EXAMPLE, always shown as one. */
export const EXAMPLE_TEST_MS = 1800;

/**
 * Every outcome a developer can meet on "Test": the success (with the
 * example time), each reason the test route answers, the client's fallback
 * for an unreadable answer ("generic") and the route's rate limit (429). The
 * route's other refusals (not found, writes closed, invalid body) concern the
 * account, not the agent.
 */
export const TEST_OUTCOMES: readonly TestOutcome[] = [
  { kind: "ok", ms: EXAMPLE_TEST_MS },
  ...TEST_REASONS.map((reason) => ({ kind: "failed" as const, reason })),
  { kind: "failed", reason: "generic" },
  { kind: "refused", refused: "rate_limited" },
];

/** A stable id per outcome: the help's row id and its "what to check" copy key. */
export function testOutcomeId(o: TestOutcome): string {
  return o.kind === "ok" ? "ok" : o.kind === "failed" ? o.reason : o.refused;
}

// ── J3: the landing's PUBLIC test (POST /api/public/agent-test, #525) ───────
// Its answers (lib/public-agent-test/handler.ts):
//   200 { ok: true, ms, fitsVoice } | 200 { ok: false, reason }
//   200 { ok: true, ms: 0, fitsVoice: true, sample: { question, answer } }
//       (the SAMPLE agent's exact URL only, #660: its preset question and the
//       scripted answer, plain text, shown as two bubbles, never as HTML)
//   400 invalid_body · 403 (empty) · 404 (empty: the test is off) · 503
//   409 { error: "question_changed", questions } (the demo was published or taken back since the page opened)
//   429 { error: "rate_limited" } | 429 { error: "sample_rate_limited" } (the sample's own bucket)
// A failed reason goes through testResultKey above (one mapping); a refusal
// is a calm sentence, never its code; a 404 hides the block.

/** The agent's own address or answer failed; never a refusal of ours (session, rate limit) nor an unreadable reply. */
export function agentItselfFailed(state: TestState): boolean {
  return state !== null && typeof state === "object" && state.kind === "failed" && (PUBLIC_TEST_REASONS as readonly string[]).includes(state.reason);
}

/** The reasons the public route can answer (no stored agent there: no no_agent_url). */
export const PUBLIC_TEST_REASONS = ["blocked_address", "timeout", "http_status", "bad_shape", "too_large", "network"] as const satisfies readonly FailedReason[];
export type PublicTestReason = (typeof PUBLIC_TEST_REASONS)[number];
export const PUBLIC_TEST_REFUSALS = ["invalid_body", "forbidden", "rate_limited", "unavailable"] as const;
export type PublicTestRefusal = (typeof PUBLIC_TEST_REFUSALS)[number];

/** The sample agent's exchange (#660): the question asked and its scripted answer, both plain text. */
export type SampleExchange = { question: string; answer: string };

/** The sample's own 429 (its per-IP bucket): a sentence of its own, with the sign-up link. */
export type PublicTesterRefusal = PublicTestRefusal | "sample_rate_limited";

export type PublicTestOutcome =
  | { kind: "ok"; ms: number | null; fitsVoice: boolean; sample?: SampleExchange }
  | { kind: "failed"; reason: PublicTestReason | "generic" }
  | { kind: "refused"; refused: PublicTestRefusal }
  /** The sample's own 429: the chips stay aria-disabled for `retryAfterS` seconds (its Retry-After header). */
  | { kind: "refused"; refused: "sample_rate_limited"; retryAfterS: number }
  /** 409: the pressed chip is no longer one of the demo's questions; `questions` = today's, null = the coffee shop's again. */
  | { kind: "changed"; questions: { id: string; text: string }[] | null }
  /** 404: the switch is off (or the request did not come through the vox site): hide the block. */
  | { kind: "off" };

export type PublicTestKey =
  | "testResult.fitsBoth"
  | "testResult.fitsLead"
  | "tryAgent.empty"
  | "tryAgent.sampleLimited"
  | "tryAgent.changed"
  | `tryAgent.refused.${PublicTestRefusal}`
  | `tryAgent.sampleAnswered.${SampleAnsweredKey}`;

/** The answered lines that name the agent: with the SAMPLE agent chosen they say « L'agent d'exemple » (VP 14/12). */
export const SAMPLE_ANSWERED = { "testResult.ok": "ok", "testResult.fitsBoth": "fitsBoth", "testResult.fitsLead": "fitsLead" } as const;
type SampleAnsweredKey = (typeof SAMPLE_ANSWERED)[keyof typeof SAMPLE_ANSWERED];

const PUBLIC_STATUS: Readonly<Record<number, PublicTestRefusal>> = { 400: "invalid_body", 403: "forbidden", 429: "rate_limited", 503: "unavailable" };

/** A body's `sample` when it is the exact shape (two strings); anything else → none. */
function sampleExchange(v: unknown): SampleExchange | null {
  if (!v || typeof v !== "object") return null;
  const s = v as { question?: unknown; answer?: unknown };
  return typeof s.question === "string" && typeof s.answer === "string" ? { question: s.question, answer: s.answer } : null;
}

/** Today's questions in a 409's body, in the page's language; not the exact shape → none. */
function changedQuestions(v: unknown, locale: VoxLocale): { id: string; text: string }[] | null {
  const list = v && typeof v === "object" ? (v as Record<string, unknown>)[locale] : null;
  if (!Array.isArray(list) || list.length === 0) return null;
  const out: { id: string; text: string }[] = [];
  for (const q of list as { id?: unknown; text?: unknown }[]) {
    if (!q || typeof q !== "object" || typeof q.id !== "string" || !q.id || typeof q.text !== "string" || !q.text) return null;
    out.push({ id: q.id, text: q.text });
  }
  return out;
}

/** The sample's lock when its 429 sends no readable Retry-After (seconds). */
export const SAMPLE_RETRY_DEFAULT_S = 60;
/** The longest lock a Retry-After can set (one day; a timer beyond ~24.8 days would fire at once). */
export const SAMPLE_RETRY_MAX_S = 86_400;

/**
 * A Retry-After header → whole seconds (delta-seconds only: digits, at most
 * SAMPLE_RETRY_MAX_S). Absent, an HTTP date, a fraction, a sign, anything
 * else → SAMPLE_RETRY_DEFAULT_S.
 */
export function retryAfterSeconds(header: string | null | undefined): number {
  const v = (header ?? "").trim();
  if (!/^\d{1,6}$/.test(v)) return SAMPLE_RETRY_DEFAULT_S;
  const n = Number(v);
  return n <= SAMPLE_RETRY_MAX_S ? n : SAMPLE_RETRY_DEFAULT_S;
}

/** The sample's own 429 (its lock), else null. */
export function sampleLimitOf(state: PublicTesterState): { retryAfterS: number } | null {
  return state !== null && typeof state === "object" && state.kind === "refused" && state.refused === "sample_rate_limited" ? { retryAfterS: state.retryAfterS } : null;
}

/**
 * The route's status + JSON body → the outcome. Nothing it sent becomes words,
 * except the SAMPLE's exchange (our own scripted text), kept as data for the
 * bubbles (rendered as text). A 429's body tells the sample's own limit apart;
 * that one carries its Retry-After (`retryAfter`, the header) as seconds.
 */
export function publicTestOutcome(status: number, body: unknown, retryAfter: string | null = null, locale: VoxLocale = "fr"): PublicTestOutcome {
  if (status === 404) return { kind: "off" };
  const b = (body && typeof body === "object" ? body : {}) as { ok?: unknown; ms?: unknown; fitsVoice?: unknown; reason?: unknown; error?: unknown; sample?: unknown; questions?: unknown };
  if (status === 409) {
    const questions = b.error === "question_changed" ? changedQuestions(b.questions, locale) : null;
    return questions ? { kind: "changed", questions } : { kind: "failed", reason: "generic" };
  }
  if (status === 429 && b.error === "sample_rate_limited") return { kind: "refused", refused: "sample_rate_limited", retryAfterS: retryAfterSeconds(retryAfter) };
  if (status !== 200) return Object.hasOwn(PUBLIC_STATUS, status) ? { kind: "refused", refused: PUBLIC_STATUS[status] } : { kind: "failed", reason: "generic" };
  if (b.ok === true) {
    const ok = { kind: "ok" as const, ms: typeof b.ms === "number" ? b.ms : null, fitsVoice: b.fitsVoice === true };
    const sample = sampleExchange(b.sample);
    return sample ? { ...ok, sample } : ok;
  }
  const reason = PUBLIC_TEST_REASONS.find((r) => r === b.reason);
  return { kind: "failed", reason: reason ?? "generic" };
}

/**
 * The sentence for a public outcome; null for "off" (the block hides). A pass
 * says THIS try's time and which modes it suits (VP wording), never Tamara's
 * speed; a pass without a readable time says only that the agent answered.
 */
export function publicTestMessage(o: PublicTestOutcome, locale: VoxLocale): TestMessage | null {
  if (o.kind === "off") return null;
  if (o.kind === "changed") return { key: "tryAgent.changed" };
  if (o.kind === "refused") {
    const r = o.refused;
    return r === "sample_rate_limited" ? { key: "tryAgent.sampleLimited", signupLink: true } : { key: `tryAgent.refused.${r}` };
  }
  if (o.kind === "failed") return { key: testResultKey(o) };
  const seconds = formatTestSeconds(o.ms, locale);
  if (seconds === null) return { key: "testResult.ok" };
  return { key: o.fitsVoice ? "testResult.fitsBoth" : "testResult.fitsLead", values: { seconds } };
}

/** What the landing tester holds: nothing yet, no address typed, a test running, or the outcome. */
export type PublicTesterState = null | "empty" | "running" | PublicTestOutcome;

/**
 * The tester's result line for its state; null = an empty live region (or
 * "off": the block hides). `sample` (the sample agent was tested): an answered
 * line says « L'agent d'exemple a répondu… » instead of « Votre agent … »; a
 * visitor's own address keeps « Votre agent ».
 * Task F: a sample answer that carries its exchange has NO line (the two
 * bubbles say it answered; its ms is always 0, so a time would be false): null.
 */
export function publicTesterMessage(state: PublicTesterState, locale: VoxLocale, sample = false): TestMessage | null {
  if (state === null) return null;
  if (state === "empty") return { key: "tryAgent.empty" };
  if (state === "running") return { key: "testResult.testing" };
  if (sample && sampleOf(state)) return null;
  const m = publicTestMessage(state, locale);
  if (!m || !sample || !Object.hasOwn(SAMPLE_ANSWERED, m.key)) return m;
  return { ...m, key: `tryAgent.sampleAnswered.${SAMPLE_ANSWERED[m.key as keyof typeof SAMPLE_ANSWERED]}` };
}

/**
 * A chip's outcome, once the demo may have changed since the page opened. A 400 to a PUBLISHED chip = no
 * demo is published any more: the coffee shop answers again (never « this address can't be read »).
 */
export function chipOutcome(o: PublicTestOutcome, publishedChip: boolean): PublicTestOutcome {
  return publishedChip && o.kind === "refused" && o.refused === "invalid_body" ? { kind: "changed", questions: null } : o;
}

/** The sample's exchange of a tester state (an answered sample test), else null. */
export function sampleOf(state: PublicTesterState): SampleExchange | null {
  return state !== null && typeof state === "object" && state.kind === "ok" && state.sample ? state.sample : null;
}

// The "Test" button's outcome → its message key under Vox: the ONE mapping
// the agent page (V5), the wizard (V6) and the developer help (V10) use, so
// the help shows exactly the sentences the button shows. Client-safe.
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
  | "account.agent.testResult.ok"
  | "account.agent.testResult.okTimed"
  | `account.agent.testResult.${FailedReason}`
  | `account.agent.refused.${ConnectorRefusal}`;

export function testResultKey(o: TestOutcome): TestResultKey {
  if (o.kind === "ok") return o.ms === null ? "account.agent.testResult.ok" : "account.agent.testResult.okTimed";
  if (o.kind === "failed") return `account.agent.testResult.${o.reason}`;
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

/** A message key and its values (only a timed pass has one: `seconds`). */
export type TestMessage = { key: TestResultKey | "account.agent.testing" | "account.agent.testResult.modeChanged"; values?: { seconds: string } };

export function testResultMessage(o: TestOutcome, locale: VoxLocale): TestMessage {
  const seconds = o.kind === "ok" ? formatTestSeconds(o.ms, locale) : null;
  if (o.kind === "ok" && seconds !== null) return { key: "account.agent.testResult.okTimed", values: { seconds } };
  if (o.kind === "ok") return { key: "account.agent.testResult.ok" };
  return { key: testResultKey(o) };
}

/** What a screen's test line says for its state; null = nothing yet. */
export function testStateMessage(state: TestState, locale: VoxLocale): TestMessage | null {
  if (state === null) return null;
  if (state === "running") return { key: "account.agent.testing" };
  if (state === "mode_changed") return { key: "account.agent.testResult.modeChanged" };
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

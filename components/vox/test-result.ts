// The "Test" button's outcome → its message key under Vox: the ONE mapping
// the agent page (V5), the wizard (V6) and the developer help (V10) use, so
// the help shows exactly the sentences the button shows. Client-safe.
import { TEST_REASONS, type ConnectorRefusal, type TestOutcome } from "@/lib/connectors/client/connector-requests";

type FailedReason = Extract<TestOutcome, { kind: "failed" }>["reason"];

export type TestResultKey = "account.agent.testResult.ok" | `account.agent.testResult.${FailedReason}` | `account.agent.refused.${ConnectorRefusal}`;

export function testResultKey(o: TestOutcome): TestResultKey {
  if (o.kind === "ok") return "account.agent.testResult.ok";
  if (o.kind === "failed") return `account.agent.testResult.${o.reason}`;
  return `account.agent.refused.${o.refused}`;
}

/**
 * Every outcome a developer can meet on "Test": the success, each reason the
 * test route answers, the client's fallback for an unreadable answer
 * ("generic") and the route's rate limit (429). The route's other refusals
 * (not found, writes closed, invalid body) concern the account, not the agent.
 */
export const TEST_OUTCOMES: readonly TestOutcome[] = [
  { kind: "ok" },
  ...TEST_REASONS.map((reason) => ({ kind: "failed" as const, reason })),
  { kind: "failed", reason: "generic" },
  { kind: "refused", refused: "rate_limited" },
];

/** A stable id per outcome: the help's row id and its "what to check" copy key. */
export function testOutcomeId(o: TestOutcome): string {
  return o.kind === "ok" ? "ok" : o.kind === "failed" ? o.reason : o.refused;
}

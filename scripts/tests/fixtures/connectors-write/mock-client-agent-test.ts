// Test double for @/lib/tools/client-agent-test: records each test (url,
// whether a secret was passed, its value for the test to compare, the
// language, the connector mode) and answers globalThis.__agentTestResult with
// the mode and its budget added, like the real one. Never reaches a URL.
// globalThis.__duringAgentTest runs once, while the test is running.
import { clientAgentBudgetMode, clientAgentBudgetMs } from "../../../../lib/tools/client-agent-budgets";

type Result = { ok: true; ms: number } | { ok: false; reason: string; ms?: number };
type Call = { url: string; secret: string | null; language: string; mode?: string | null };
const g = globalThis as { __agentTests?: Call[]; __agentTestResult?: Result; __duringAgentTest?: () => Promise<unknown> };
export async function runClientAgentTest(args: Call) {
  (g.__agentTests ??= []).push({ ...args });
  const during = g.__duringAgentTest;
  g.__duringAgentTest = undefined;
  await during?.();
  const mode = clientAgentBudgetMode(args.mode);
  return { ...(g.__agentTestResult ?? { ok: true, ms: 42 }), mode, budgetMs: clientAgentBudgetMs(mode) };
}

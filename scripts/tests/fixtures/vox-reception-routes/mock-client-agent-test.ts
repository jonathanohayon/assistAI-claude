// Test double for @/lib/tools/client-agent-test: the POST to the client's URL
// is recorded and "answers" in 1 ms; nothing is fetched.
export * from "../../../../lib/tools/client-agent-test";
import type { ConnectorAgentTestResult } from "../../../../lib/tools/client-agent-test";
import { record } from "./effects";
export async function runClientAgentTest(args: { url: string; secret: string | null; language: string; mode?: string | null }): Promise<ConnectorAgentTestResult> {
  record("clientAgent", { url: args.url });
  return { ok: true, ms: 1, mode: "lead", budgetMs: 2500 } as ConnectorAgentTestResult;
}

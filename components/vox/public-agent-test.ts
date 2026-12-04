// J3: the landing tester's ONE request, headless and client-safe: POST
// /api/public/agent-test (#525), same-origin (the browser sends the Origin
// header the route checks), body EXACTLY { url, language }. `fetchImpl` is
// injected so the tests record what is sent. The answer becomes an outcome
// (test-result.ts publicTestOutcome); nothing the server or the visitor's
// agent sent is turned into words.
import type { VoxLocale } from "./locales";
import { publicTestOutcome, type PublicTestOutcome } from "./test-result";

export const PUBLIC_AGENT_TEST_PATH = "/api/public/agent-test";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export function publicAgentTestBody(url: string, language: VoxLocale): string {
  return JSON.stringify({ url, language });
}

export async function runPublicAgentTest(url: string, language: VoxLocale, fetchImpl: FetchLike = (u, i) => fetch(u, i)): Promise<PublicTestOutcome> {
  try {
    const res = await fetchImpl(PUBLIC_AGENT_TEST_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: publicAgentTestBody(url, language),
    });
    const body: unknown = res.status === 200 ? await res.json().catch(() => null) : null;
    return publicTestOutcome(res.status, body);
  } catch {
    return { kind: "failed", reason: "generic" };
  }
}

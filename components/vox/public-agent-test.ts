// J3: the landing tester's ONE request, headless and client-safe: POST
// /api/public/agent-test (#525), same-origin (the browser sends the Origin
// header the route checks), body EXACTLY { url, language } (task F: plus
// `question`, a preset chip's id, for the SAMPLE agent only). `fetchImpl` is
// injected so the tests record what is sent. The answer becomes an outcome
// (test-result.ts publicTestOutcome); nothing the server or the visitor's
// agent sent is turned into words.
import type { SampleQuestionId } from "@/lib/sample-agent";

import type { VoxLocale } from "./locales";
import { publicTestOutcome, type PublicTestOutcome } from "./test-result";

export const PUBLIC_AGENT_TEST_PATH = "/api/public/agent-test";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** `question` only when given (a sample chip): without it the body stays exactly { url, language }. */
export function publicAgentTestBody(url: string, language: VoxLocale, question?: SampleQuestionId): string {
  return JSON.stringify(question ? { url, language, question } : { url, language });
}

export async function runPublicAgentTest(url: string, language: VoxLocale, fetchImpl: FetchLike = (u, i) => fetch(u, i), question?: SampleQuestionId): Promise<PublicTestOutcome> {
  try {
    const res = await fetchImpl(PUBLIC_AGENT_TEST_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: publicAgentTestBody(url, language, question),
    });
    // 200: the outcome; 429: which limit (the sample's own, or the ordinary one) and its Retry-After.
    const body: unknown = res.status === 200 || res.status === 429 ? await res.json().catch(() => null) : null;
    return publicTestOutcome(res.status, body, res.status === 429 ? res.headers.get("Retry-After") : null);
  } catch {
    return { kind: "failed", reason: "generic" };
  }
}

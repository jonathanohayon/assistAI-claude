// Test-only stand-in for "@/lib/rate-limit-db" (no Postgres), mapped in by a
// test tsconfig (scripts/tests/session-dry-run.test.ts), never imported by the
// app. Records every consume and answers what the test set (default: allowed).

import type { RateLimitResult } from "../../../lib/rate-limit-db-core";

export type { RateLimitResult } from "../../../lib/rate-limit-db-core";

type ConsumeOpts = { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number };

const seen: ConsumeOpts[] = [];
let answer: RateLimitResult = { ok: true };

export function setRateLimitAnswer(r: RateLimitResult): void {
  answer = r;
}
export function rateLimitCalls(): ConsumeOpts[] {
  return seen;
}

export async function consumeRateLimit(opts: ConsumeOpts): Promise<RateLimitResult> {
  seen.push({ ...opts });
  return answer;
}

export async function refundRateLimit(): Promise<boolean> {
  return true;
}

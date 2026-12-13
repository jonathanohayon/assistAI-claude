// POST /api/public/sample-agent: the vox SAMPLE AGENT (lib/sample-agent.ts).
// Public, no session, no account data read, nothing stored.
//
//   200 { answer }                      the fixed answer for the turn
//   400 { error: "invalid_body" }       not a JSON object
//   413 { error: "body_too_large" }     over SAMPLE_AGENT_MAX_BODY_BYTES
//   429 { error: "rate_limited" }       over the per-IP limit (+ Retry-After)
//
// The per-IP limit FAILS OPEN: the sample is scripted (no cost, nothing to
// abuse) and sits on a live call's path, so a limiter outage must not drop
// the caller's turn. Fixed error codes only on the wire.
import { NextResponse } from "next/server";

import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import {
  SAMPLE_AGENT_LIMIT,
  SAMPLE_AGENT_MAX_BODY_BYTES,
  parseSampleAgentBody,
  sampleAnswer,
} from "@/lib/sample-agent";

export interface SampleAgentDeps {
  /** consumeRateLimit (lib/rate-limit-db.ts). */
  consume: (args: { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number }) => Promise<RateLimitResult>;
  /** The keyed hash of the client IP (lib/verification-limits/policy.ts limiterKey ∘ clientIp). */
  ipKey: (headers: Headers) => string;
  /** One log line when the limiter is down (never the request's content). */
  onLimiterDown: () => void;
}

const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

async function readCapped(req: Request): Promise<{ ok: true; text: string } | { ok: false }> {
  const declared = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > SAMPLE_AGENT_MAX_BODY_BYTES) return { ok: false };
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > SAMPLE_AGENT_MAX_BODY_BYTES) return { ok: false };
  return { ok: true, text };
}

export async function handleSampleAgent(req: Request, deps: SampleAgentDeps): Promise<Response> {
  try {
    const rl = await deps.consume({ ...SAMPLE_AGENT_LIMIT, accountId: deps.ipKey(req.headers) });
    if (!rl.ok) return json({ error: "rate_limited" }, 429, { "Retry-After": String(Math.max(1, rl.retryAfterSec)) });
  } catch {
    deps.onLimiterDown();
  }

  const read = await readCapped(req);
  if (!read.ok) return json({ error: "body_too_large" }, 413);
  let parsed: unknown;
  try {
    parsed = JSON.parse(read.text);
  } catch {
    return json({ error: "invalid_body" }, 400);
  }
  const turn = parseSampleAgentBody(parsed);
  if (!turn) return json({ error: "invalid_body" }, 400);
  return json({ answer: sampleAnswer(turn.question, turn.language) });
}

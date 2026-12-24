// POST /api/public/sample-agent: the vox SAMPLE AGENT (lib/sample-agent.ts).
// Public, no session, no account data read, nothing stored.
//
//   200 { answer }                      the answer for the turn: the coffee shop's script, or, when an admin has
//                                       published a demo text (lib/demo-agent), an answer from that text
//   400 { error: "invalid_body" }       not a JSON object
//   413 { error: "body_too_large" }     over SAMPLE_AGENT_MAX_BODY_BYTES
//   429 { error: "rate_limited" }       over the limit (+ Retry-After)
//
// The limit's key (#724):
//   - OUR voice worker (x-tamara-sample-secret VERIFIED against the
//     dedicated SAMPLE_AGENT_SECRET, constant time; never the INTERNAL_SECRET,
//     which unlocks nothing here) naming a
//     connector (x-tamara-connector-id, a uuid) → one count per connector,
//     in its own bucket: tenants behind the worker's one IP never starve
//     each other;
//   - anyone else, and a missing / wrong secret or a missing / malformed
//     connector id → one count per client IP, exactly as before. A forged
//     connector id without the secret is ignored, so a client cannot escape
//     its IP limit by inventing one;
//   - a call of a connector whose served address carries OUR signature
//     (lib/sample-agent-token.ts, in the query) → that connector's count too.
//
// The limit FAILS OPEN: the script costs nothing and sits on a live call's
// path, so a limiter outage must not drop the caller's turn. What a published
// text may cost has its own ceiling, which fails closed (lib/demo-agent/spend.ts).
// Fixed error codes only on the wire.
import { NextResponse } from "next/server";

import type { DemoPublished } from "@/lib/demo-agent/contract";
import type { RateLimitResult } from "@/lib/rate-limit-db-core";
import {
  SAMPLE_AGENT_CONNECTOR_HEADER,
  SAMPLE_AGENT_CONNECTOR_LIMIT,
  SAMPLE_AGENT_LIMIT,
  SAMPLE_AGENT_MAX_BODY_BYTES,
  SAMPLE_AGENT_SECRET_HEADER,
  parseSampleAgentBody,
  sampleAnswer,
  type SampleAgentLanguage,
} from "@/lib/sample-agent";

export interface SampleAgentDeps {
  /** consumeRateLimit (lib/rate-limit-db.ts). */
  consume: (args: { bucket: string; accountId: string; windowMs: number; perAccount: number; global: number }) => Promise<RateLimitResult>;
  /** The keyed hash of the client IP (lib/verification-limits/policy.ts limiterKey ∘ clientIp). */
  ipKey: (headers: Headers) => string;
  /** One log line when the limiter is down (never the request's content). */
  onLimiterDown: () => void;
  /** The server's SAMPLE_AGENT_SECRET (unset or empty: no caller is the worker, all per IP). */
  sampleSecret: string | undefined;
  /** Constant-time compare (lib/api/auth-guards.ts safeEqual). */
  safeEqual: (a: string, b: string) => boolean;
  /** The connector our signed address names, null when the signature isn't ours (lib/sample-agent-token.ts). Absent = no signed address. */
  signedConnector?: (url: string) => string | null;
  /** The published demo text (lib/demo-agent). Absent, or null published = the coffee shop's script. */
  demo?: {
    published: () => Promise<DemoPublished | null>;
    /** Never throws, never empty (lib/demo-agent/answer.ts answerDemo). `startedAt` = Date.now() at the request's arrival. */
    answer: (p: DemoPublished, question: string, language: SampleAgentLanguage, startedAt: number) => Promise<string>;
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The bucket and key for this request: per connector ONLY for the verified
 * worker naming a well-formed connector id; per IP otherwise (today's rule).
 */
export function sampleAgentLimit(
  headers: Headers,
  deps: Pick<SampleAgentDeps, "ipKey" | "sampleSecret" | "safeEqual" | "signedConnector">,
  url?: string,
): { rule: typeof SAMPLE_AGENT_LIMIT | typeof SAMPLE_AGENT_CONNECTOR_LIMIT; accountId: string } {
  const expected = deps.sampleSecret;
  const provided = headers.get(SAMPLE_AGENT_SECRET_HEADER);
  const verified = Boolean(expected && provided && deps.safeEqual(provided, expected));
  const connector = headers.get(SAMPLE_AGENT_CONNECTOR_HEADER)?.trim() ?? "";
  if (verified && UUID_RE.test(connector)) {
    return { rule: SAMPLE_AGENT_CONNECTOR_LIMIT, accountId: `connector:${connector.toLowerCase()}` };
  }
  const signed = url ? (deps.signedConnector?.(url) ?? null) : null;
  if (signed) return { rule: SAMPLE_AGENT_CONNECTOR_LIMIT, accountId: `connector:${signed.toLowerCase()}` };
  return { rule: SAMPLE_AGENT_LIMIT, accountId: deps.ipKey(headers) };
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
  const startedAt = Date.now();
  try {
    const { rule, accountId } = sampleAgentLimit(req.headers, deps, req.url);
    const rl = await deps.consume({ ...rule, accountId });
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
  const published = (await deps.demo?.published().catch(() => null)) ?? null;
  if (deps.demo && published) return json({ answer: await deps.demo.answer(published, turn.question, turn.language, startedAt) });
  return json({ answer: sampleAnswer(turn.question, turn.language) });
}

import { NextRequest, NextResponse } from "next/server";

import { AGENT_REACH_LIMIT } from "@/lib/connectors/agent-reach-policy";
import { connectorsWriteGate, jsonBody, respond } from "@/lib/connectors/route-gate";
import { testConnector } from "@/lib/connectors/write";
import { consumeRateLimit, type RateLimitResult } from "@/lib/rate-limit-db";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

// POST /api/dashboard/connectors/[id]/test (B4, behind CONNECTORS_WRITE):
// one mock question to that connector's agent (lib/tools/client-agent-test.ts).
//   { language?: "fr" | "he" | "en" } (default: the account's primary language)
//   → 200 { ok: true, ms, mode, budgetMs, lastTestAt, exchange? }
//       | { ok: false, reason, ms?, mode, budgetMs, lastTestAt }
//   timed out at the connector MODE's budget (voice 2000, lead 2500 ms: the
//   worker's, lib/tools/client-agent-budgets.ts); ms = the agent's measured
//   time, absent when nothing was measured (no url, a refused address)
//   — never the remote body; `exchange` { question, answer } = the question
//   asked and the text a call would speak, for the owner's own vox session
//   only (lib/connectors/test-exchange.ts), no-store; writes last_test_at / last_test_ok ("legacy":
//   read-only, lastTestAt null; null too when the agent changed during the test).
//   429 { error: "rate_limited" } + Retry-After: the account's ONE budget for
//   reaching its own agent (lib/connectors/agent-reach-policy.ts, 10 per
//   account per 10 min, the shared DB limiter), SHARED with the microphone
//   test of a "voice" connector (POST /api/vox/mic-session). Counted only
//   when the agent is about to be called (a refused test is not counted).
//   503 { error: "unavailable" } when the limiter is down (fails closed).
export async function POST(req: NextRequest, ctx: Ctx) {
  const gate = await connectorsWriteGate(req);
  if (!gate.ok) return gate.response;
  // Site guard (lib/api/site-guard.ts, reception + vox only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(gate.actor.userId, ["reception", "vox"]);
  if (siteRefusal) return siteRefusal;
  const { id } = await ctx.params;
  const body = await jsonBody(req);
  const b = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : body === undefined ? {} : null;
  if (!b || (b.language !== undefined && typeof b.language !== "string")) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  // Counted right before the agent is called (testConnector's beforeReach):
  // a refused test (not found, wrong site) is neither counted nor written.
  let retryAfterSec: number | null = null;
  const outcome = await testConnector(gate.actor, id, b.language as string | undefined, async () => {
    let verdict: RateLimitResult;
    try {
      verdict = await consumeRateLimit({ ...AGENT_REACH_LIMIT, accountId: gate.actor.userId });
    } catch {
      return { ok: false, status: 503, body: { error: "unavailable" } };
    }
    if (verdict.ok) return null;
    retryAfterSec = verdict.retryAfterSec;
    return { ok: false, status: 429, body: { error: "rate_limited" } };
  });
  if (retryAfterSec !== null) {
    return NextResponse.json(outcome.body, { status: outcome.status, headers: { "Retry-After": String(retryAfterSec) } });
  }
  const res = respond(outcome);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

import { NextRequest, NextResponse } from "next/server";

import { AGENT_REACH_LIMIT } from "@/lib/connectors/agent-reach-policy";
import { connectorsWriteGate, jsonBody, respond } from "@/lib/connectors/route-gate";
import { testConnector } from "@/lib/connectors/write";
import { consumeRateLimit, type RateLimitResult } from "@/lib/rate-limit-db";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

// POST /api/dashboard/connectors/[id]/test (B4, behind CONNECTORS_WRITE):
// one mock question to that connector's agent (lib/tools/client-agent-test.ts).
//   { language?: "fr" | "he" | "en" } (default: the account's primary language)
//   → 200 { ok: true, ms, mode, budgetMs, lastTestAt }
//       | { ok: false, reason, ms?, mode, budgetMs, lastTestAt }
//   timed out at the connector MODE's budget (voice 2000, lead 2500 ms: the
//   worker's, lib/tools/client-agent-budgets.ts); ms = the agent's measured
//   time, absent when nothing was measured (no url, a refused address)
//   — NEVER the remote body; writes last_test_at / last_test_ok ("legacy":
//   read-only, lastTestAt null).
//   429 { error: "rate_limited" } + Retry-After: the account's ONE budget for
//   reaching its own agent (lib/connectors/agent-reach-policy.ts, 5 per
//   account per 10 min, the shared DB limiter), SHARED with the microphone
//   test of a "voice" connector (POST /api/vox/mic-session).
//   503 { error: "unavailable" } when the limiter is down (fails closed).
export async function POST(req: NextRequest, ctx: Ctx) {
  const gate = await connectorsWriteGate(req);
  if (!gate.ok) return gate.response;
  const { id } = await ctx.params;
  const body = await jsonBody(req);
  const b = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : body === undefined ? {} : null;
  if (!b || (b.language !== undefined && typeof b.language !== "string")) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  let verdict: RateLimitResult;
  try {
    verdict = await consumeRateLimit({ ...AGENT_REACH_LIMIT, accountId: gate.actor.userId });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  if (!verdict.ok) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(verdict.retryAfterSec) } });
  }
  return respond(await testConnector(gate.actor, id, b.language as string | undefined));
}

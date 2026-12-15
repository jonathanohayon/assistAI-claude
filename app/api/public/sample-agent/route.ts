import { safeEqual } from "@/lib/api/auth-guards";
import { handleSampleAgent } from "@/lib/sample-agent-handler";
import { clientIp } from "@/lib/rate-limit";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import { limiterKey } from "@/lib/verification-limits/policy";

export const dynamic = "force-dynamic";

// POST /api/public/sample-agent — the vox sample agent (task C): a scripted
// fictional business speaking the client-agent contract. Contract, limits and
// codes: lib/sample-agent-handler.ts; the script: lib/sample-agent.ts.
export async function POST(req: Request) {
  return handleSampleAgent(req, {
    consume: (args) => consumeRateLimit(args),
    ipKey: (headers) => limiterKey(clientIp(headers)),
    onLimiterDown: () => console.warn("[sample-agent] rate limiter unavailable; answering (fail-open)"),
    // The sample's OWN secret (#724); never the INTERNAL_SECRET.
    sampleSecret: process.env.SAMPLE_AGENT_SECRET,
    safeEqual,
  });
}

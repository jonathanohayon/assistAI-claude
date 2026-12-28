import { verifiedWriteGate } from "@/lib/api/auth-guards";
import { handleTestStart } from "@/lib/live-test/start";
import { testStartDeps } from "@/lib/live-test/start-deps";

export const dynamic = "force-dynamic";

// POST /api/live-test/start: the signed-in tests' second step, once the page
// has joined its room. Contract: lib/live-test/start.ts.
export async function POST(req: Request) {
  // A test bills a call: verified e-mail first (lib/api/verified-gate.ts).
  const unverified = await verifiedWriteGate();
  if (unverified) return unverified;
  return handleTestStart(req, testStartDeps());
}

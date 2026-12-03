import { handlePublicAgentTest } from "@/lib/public-agent-test/handler";
import { publicAgentTestDeps } from "@/lib/public-agent-test/deps";

export const dynamic = "force-dynamic";

// POST /api/public/agent-test — the vox site's public agent test (J3).
// Inert unless PUBLIC_AGENT_TEST=on; vox only, through the relay only.
// Contract and gates: lib/public-agent-test/handler.ts.
export async function POST(req: Request) {
  return handlePublicAgentTest(req, publicAgentTestDeps());
}

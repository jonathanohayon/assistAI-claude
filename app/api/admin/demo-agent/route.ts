import { requireAdmin } from "@/lib/api/auth-guards";
import { handleDemoState } from "@/lib/demo-agent/admin-handler";
import { demoAdminDeps } from "@/lib/demo-agent/deps";

export const dynamic = "force-dynamic";

// GET /api/admin/demo-agent — ADMIN ONLY. The demo agent's draft, what is published, today's spend.
// Contract and codes of this route and the ones below it: lib/demo-agent/admin-handler.ts.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return handleDemoState(demoAdminDeps());
}

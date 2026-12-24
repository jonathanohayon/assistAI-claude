import { requireAdmin } from "@/lib/api/auth-guards";
import { handleDemoPrepare } from "@/lib/demo-agent/admin-handler";
import { demoAdminDeps } from "@/lib/demo-agent/deps";

export const dynamic = "force-dynamic";

// POST /api/admin/demo-agent/prepare — ADMIN ONLY. What publishing the draft would show and say; the site doesn't change. Contract: lib/demo-agent/admin-handler.ts.
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return handleDemoPrepare(req, guard.admin.id, demoAdminDeps());
}

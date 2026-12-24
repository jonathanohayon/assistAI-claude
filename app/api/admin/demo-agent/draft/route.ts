import { requireAdmin } from "@/lib/api/auth-guards";
import { handleDemoDraft } from "@/lib/demo-agent/admin-handler";
import { demoAdminDeps } from "@/lib/demo-agent/deps";

export const dynamic = "force-dynamic";

// PUT /api/admin/demo-agent/draft — ADMIN ONLY. Saves the draft; the site doesn't change. Contract: lib/demo-agent/admin-handler.ts.
export async function PUT(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return handleDemoDraft(req, demoAdminDeps());
}

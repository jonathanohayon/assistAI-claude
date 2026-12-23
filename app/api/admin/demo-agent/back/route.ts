import { requireAdmin } from "@/lib/api/auth-guards";
import { handleDemoBack } from "@/lib/demo-agent/admin-handler";
import { demoAdminDeps } from "@/lib/demo-agent/deps";

export const dynamic = "force-dynamic";

// POST /api/admin/demo-agent/back — ADMIN ONLY. Puts the previous version back on the site. Contract: lib/demo-agent/admin-handler.ts.
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return handleDemoBack(req, guard.admin.id, demoAdminDeps());
}

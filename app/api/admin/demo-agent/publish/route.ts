import { requireAdmin } from "@/lib/api/auth-guards";
import { handleDemoPublish } from "@/lib/demo-agent/admin-handler";
import { demoAdminDeps } from "@/lib/demo-agent/deps";

export const dynamic = "force-dynamic";

// POST /api/admin/demo-agent/publish — ADMIN ONLY. Puts a prepared version on the site. Contract: lib/demo-agent/admin-handler.ts.
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return handleDemoPublish(req, guard.admin.id, demoAdminDeps());
}

import { requireAdmin } from "@/lib/api/auth-guards";
import { handleDemoOriginal } from "@/lib/demo-agent/admin-handler";
import { demoAdminDeps } from "@/lib/demo-agent/deps";

export const dynamic = "force-dynamic";

// POST /api/admin/demo-agent/original — ADMIN ONLY. Puts the original coffee shop back on the site. Contract: lib/demo-agent/admin-handler.ts.
export async function POST() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return handleDemoOriginal(guard.admin.id, demoAdminDeps());
}

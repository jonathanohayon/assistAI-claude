import { requireAdmin } from "@/lib/api/auth-guards";
import { handleDemoAsk } from "@/lib/demo-agent/admin-handler";
import { demoAdminDeps } from "@/lib/demo-agent/deps";

export const dynamic = "force-dynamic";

// POST /api/admin/demo-agent/ask — ADMIN ONLY. One question to the text being written. Contract: lib/demo-agent/admin-handler.ts.
export async function POST(req: Request) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return handleDemoAsk(req, guard.admin.id, demoAdminDeps());
}

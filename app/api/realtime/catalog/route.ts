import { requireAdmin } from "@/lib/api/auth-guards";
import { realtimeCatalogResponse } from "@/lib/realtime-catalog";

export type { CatalogModel, CatalogResponse } from "@/lib/realtime-catalog";

// GET /api/realtime/catalog: the realtime models + voices for the ADMIN engine
// picker (components/bricks/voice/VoiceAdminFields.tsx, via
// lib/use-realtime-catalog.ts, rendered only for admins). It names suppliers
// and model ids, so it is admin-only: signed out → 401, tenant → 403
// (requireAdmin), before anything is fetched. Logic: lib/realtime-catalog.ts.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return realtimeCatalogResponse();
}

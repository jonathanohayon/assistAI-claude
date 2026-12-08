// GET / PATCH /api/admin/users/[userId]/connectors/[id]/voice — ADMIN ONLY.
// The « Voix et style » of a tenant's agent as an admin sees it (viewer
// "admin": warmth / emotion shown « en test » on every engine, savable
// before they open to tenants). Same contract, codes and limits as the vox
// route (lib/voice/connector-voice-save.ts); 401 / 403 from requireAdmin.
import { requireAdmin } from "@/lib/api/auth-guards";
import { connectorVoiceDbDeps } from "@/lib/voice/connector-voice-deps";
import { getConnectorVoice, saveConnectorVoice } from "@/lib/voice/connector-voice-save";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ userId: string; id: string }>;
}

export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { userId, id } = await ctx.params;
  return getConnectorVoice({ userId: userId.toLowerCase(), connectorId: id.toLowerCase(), viewer: "admin" }, connectorVoiceDbDeps);
}

export async function PATCH(req: Request, ctx: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { userId, id } = await ctx.params;
  return saveConnectorVoice(req, { userId: userId.toLowerCase(), connectorId: id.toLowerCase(), viewer: "admin" }, connectorVoiceDbDeps);
}

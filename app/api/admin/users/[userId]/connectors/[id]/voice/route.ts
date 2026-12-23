// GET / PATCH /api/admin/users/[userId]/connectors/[id]/voice — ADMIN ONLY.
// The « Voix et style » of a tenant's agent as an admin sees it (viewer
// "admin": warmth / emotion shown « en test » on every engine, savable
// before they open to tenants). Same contract, codes and limits as the vox
// route (lib/voice/connector-voice-save.ts); 401 / 403 from requireAdmin.
import { requireAdmin } from "@/lib/api/auth-guards";
import { connectorVoiceDbDeps, voiceAccountSite } from "@/lib/voice/connector-voice-deps";
import { getConnectorVoice, saveConnectorVoice } from "@/lib/voice/connector-voice-save";
import { voxEngineChoiceEnabled } from "@/lib/voice/engine-choice-switch";
import { voxOpenedTones } from "@/lib/voice/tones-switch";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ userId: string; id: string }>;
}

/** The account's site (the engine choice and the tones are vox only); read only with one of them on (off = today's route, no read). */
const siteOf = async (userId: string) => (voxEngineChoiceEnabled() || (await voxOpenedTones(userId)).length ? voiceAccountSite(userId.toLowerCase()).catch(() => null) : null);

export async function GET(_req: Request, ctx: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { userId, id } = await ctx.params;
  return getConnectorVoice({ userId: userId.toLowerCase(), connectorId: id.toLowerCase(), viewer: "admin", site: await siteOf(userId) }, connectorVoiceDbDeps);
}

export async function PATCH(req: Request, ctx: Ctx) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { userId, id } = await ctx.params;
  return saveConnectorVoice(req, { userId: userId.toLowerCase(), connectorId: id.toLowerCase(), viewer: "admin", site: await siteOf(userId) }, connectorVoiceDbDeps);
}

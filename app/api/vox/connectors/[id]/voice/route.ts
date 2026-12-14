// GET / PATCH /api/vox/connectors/[id]/voice — the vox « Voix et style » of
// one of the account's agents: the view, and the save (what you test is what
// you save). A vox account only (else 404); viewer "tenant", the opened style
// controls read on the server (never from the client). A signed-in ADMIN's GET
// also carries each engine option's `cost` (users.role read here); for anyone
// else the field is absent. Contract, codes and limits:
// lib/voice/connector-voice-save.ts.
import { eq } from "drizzle-orm";

import { auth } from "@/auth";
import { verifiedWriteGate } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { connectorVoiceDbDeps, voiceAccountSite } from "@/lib/voice/connector-voice-deps";
import { voxConnectorVoice, type VoxConnectorVoiceDeps } from "@/lib/voice/connector-voice-save";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

const deps = (): VoxConnectorVoiceDeps => ({
  ...connectorVoiceDbDeps,
  session: async () => {
    const s = await auth();
    return s?.user?.id ? { userId: s.user.id } : null;
  },
  accountSite: voiceAccountSite,
  // The same role read as requireAdmin (users.role): an admin's GET also carries the options' `cost`.
  isAdmin: async (userId) => {
    const [me] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
    return me?.role === "admin";
  },
});

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return voxConnectorVoice(req, "GET", id, deps());
}

export async function PATCH(req: Request, ctx: Ctx) {
  // A save writes: verified e-mail first (lib/api/verified-gate.ts), before anything is read.
  const unverified = await verifiedWriteGate();
  if (unverified) return unverified;
  const { id } = await ctx.params;
  return voxConnectorVoice(req, "PATCH", id, deps());
}

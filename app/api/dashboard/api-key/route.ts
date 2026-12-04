import { NextResponse } from "next/server";

import { auth } from "@/auth";
import { verifiedWriteGate } from "@/lib/api/auth-guards";
import { generateApiKey, getApiKeyMeta, revokeApiKey } from "@/lib/api-keys";
import { logEvent } from "@/lib/logger";

// Gestion de la clé API tenant (API publique v1 /api/v1/transcripts).
// Session-auth (dashboard). La clé en clair n'est renvoyée qu'au POST
// (génération) — jamais en GET.

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const meta = await getApiKeyMeta(session.user.id);
  return NextResponse.json({ meta });
}

export async function POST() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Verified e-mail before any write (lib/api/verified-gate.ts).
  const unverified = await verifiedWriteGate();
  if (unverified) return unverified;
  const { key, prefix, createdAt } = await generateApiKey(session.user.id);
  await logEvent({
    source: "auth",
    event: "api_key_generated",
    message: `Clé API (re)générée (prefix ${prefix})`,
    userId: session.user.id,
  });
  // key renvoyée UNE seule fois.
  return NextResponse.json({ key, meta: { prefix, createdAt } });
}

export async function DELETE() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // Verified e-mail before any write (lib/api/verified-gate.ts).
  const unverified = await verifiedWriteGate();
  if (unverified) return unverified;
  await revokeApiKey(session.user.id);
  await logEvent({
    source: "auth",
    event: "api_key_revoked",
    message: "Clé API révoquée",
    userId: session.user.id,
  });
  return NextResponse.json({ ok: true });
}

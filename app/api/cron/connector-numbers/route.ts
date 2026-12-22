import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { runConnectorNumberCleanup } from "@/lib/connectors/numbers";

export const dynamic = "force-dynamic";

// Cron (B5): settles connector number claims (lib/connectors/numbers.ts
// runConnectorNumberCleanup): a claimed number not attached to a connector
// within 24 h is released; a failed release on delete is retried; a crashed
// claim (pending > 1 h) is settled. Runs whatever CONNECTOR_NUMBERS says (it
// only ever releases). Auth: INTERNAL_SECRET via x-internal-secret (Railway
// scheduler; hourly).
export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;
  const summary = await runConnectorNumberCleanup();
  return NextResponse.json({ ok: true, ...summary });
}

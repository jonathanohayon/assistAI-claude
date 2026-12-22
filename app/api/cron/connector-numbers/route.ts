import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { refreshNumberCountries } from "@/lib/connectors/number-countries";
import { runConnectorNumberCleanup } from "@/lib/connectors/numbers";

export const dynamic = "force-dynamic";

// Cron (B5): settles connector number claims (lib/connectors/numbers.ts
// runConnectorNumberCleanup): a claimed number not attached to a connector
// within 24 h is released; a failed release on delete is retried; a crashed
// claim (pending > 1 h) is settled. Runs whatever CONNECTOR_NUMBERS says (it
// only ever releases). Auth: INTERNAL_SECRET via x-internal-secret (Railway
// scheduler; hourly). Then the list of countries is read again when it is
// about to be a day old (lib/connectors/number-countries.ts).
export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;
  const summary = await runConnectorNumberCleanup();
  // Once a day in fact (it keeps a fresh list), and never buys.
  const countries = await refreshNumberCountries();
  return NextResponse.json({ ok: true, ...summary, countries });
}

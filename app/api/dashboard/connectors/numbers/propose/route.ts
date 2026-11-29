import { NextRequest, NextResponse } from "next/server";

import { connectorNumbersGate } from "@/lib/connectors/numbers-gate";
import { proposeNumber } from "@/lib/connectors/numbers";

export const dynamic = "force-dynamic";

// GET /api/dashboard/connectors/numbers/propose?country=IL[&exclude=<e164>,<e164>]
// (B5, behind CONNECTOR_NUMBERS then CONNECTORS_WRITE) → 200
//   { number: { e164, label? } | null }: ONE number to propose (the wizard's
//   "Son numéro"); "En voir un autre" = call again with the shown numbers in
//   ?exclude. SEARCH ONLY: never buys. Rate-limited per account (429).
// 400 country_unavailable (anything but IL), 502 search_failed.
export async function GET(req: NextRequest) {
  const gate = await connectorNumbersGate(req);
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const o = await proposeNumber(gate.actor, gate.kind, { country: sp.get("country"), exclude: sp.get("exclude") });
  return NextResponse.json(o.body, { status: o.status });
}

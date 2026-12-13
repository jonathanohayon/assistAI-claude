import { NextRequest, NextResponse } from "next/server";

import { connectorNumbersGate } from "@/lib/connectors/numbers-gate";
import { proposeNumber } from "@/lib/connectors/numbers";

export const dynamic = "force-dynamic";

// GET /api/dashboard/connectors/numbers/propose?country=IL&connectorId=<uuid>[&exclude=<e164>,<e164>]
// (B5, behind CONNECTOR_NUMBERS then CONNECTORS_WRITE) → 200
//   { numbers: [≤ 5 × { e164, label? }], number: numbers[0] | null,
//     offerToken: string | null }: the numbers to propose for THAT connector
//   (the caller's own, live) and the signed offer the claim must carry
//   (lib/connectors/offer-token.ts, 10 min). "Voir d'autres numéros" = call
//   again with every shown number in ?exclude (a fresh token). `number` is
//   kept for older clients. SEARCH ONLY: never buys. Rate-limited per
//   account (429).
// 400 country_unavailable (anything but IL), 400 invalid_query (connectorId),
// 404 not_found (not the caller's connector), 503 offer_unavailable (no
// signing key), 502 search_failed (incl. the search timeout).
export async function GET(req: NextRequest) {
  const gate = await connectorNumbersGate(req);
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const o = await proposeNumber(gate.actor, gate.kind, { country: sp.get("country"), exclude: sp.get("exclude"), connectorId: sp.get("connectorId") });
  return NextResponse.json(o.body, { status: o.status });
}

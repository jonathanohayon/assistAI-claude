import { NextRequest, NextResponse } from "next/server";

import { connectorNumbersGate } from "@/lib/connectors/numbers-gate";
import { proposeNumber } from "@/lib/connectors/numbers";

export const dynamic = "force-dynamic";

// GET /api/dashboard/connectors/numbers/propose?country=IL&connectorId=<uuid>[&exclude=<e164>,<e164>][&contains=<digits>]
// (B5, behind CONNECTOR_NUMBERS then CONNECTORS_WRITE) → 200
//   { numbers: [≤ 5 × { e164, label? }], number: numbers[0] | null,
//     offerToken: string | null }: the numbers to propose for THAT connector
//   (the caller's own, live) and the signed offer the claim must carry
//   (lib/connectors/offer-token.ts, 10 min). "Voir d'autres numéros" = call
//   again with every shown number in ?exclude (a fresh token). `number` is
//   kept for older clients. SEARCH ONLY: never buys. Rate-limited per
//   account (429).
// `contains` (#722): 2–8 digits the number must carry (lib/connectors/
// number-contains.ts); absent / blank = no filter.
// 400 country_unavailable (closed: lib/connectors/number-countries.ts), 400 invalid_query (connectorId,
// or contains),
// 404 not_found (not the caller's connector), 503 offer_unavailable (no
// signing key), 502 search_failed (incl. the search timeout).
export async function GET(req: NextRequest) {
  const gate = await connectorNumbersGate(req);
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const o = await proposeNumber(gate.actor, gate.kind, { country: sp.get("country"), exclude: sp.get("exclude"), connectorId: sp.get("connectorId"), contains: sp.get("contains") });
  return NextResponse.json(o.body, { status: o.status });
}

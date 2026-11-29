import { NextRequest, NextResponse } from "next/server";

import { connectorNumbersGate } from "@/lib/connectors/numbers-gate";
import { claimNumber, parseClaim } from "@/lib/connectors/numbers";
import { jsonBody } from "@/lib/connectors/route-gate";

export const dynamic = "force-dynamic";

// POST /api/dashboard/connectors/numbers/claim (B5, behind CONNECTOR_NUMBERS
// then CONNECTORS_WRITE) { e164, country, idempotencyKey (a client UUID) }
//   → 201 { phoneNumberId, e164 }: the number is BOUGHT and on the account;
//   then B4's POST /api/dashboard/connectors creates the connector on it.
// The same key again → the same result, never a second purchase.
// Refusals: lib/connectors/numbers.ts claimNumber.
export async function POST(req: NextRequest) {
  const gate = await connectorNumbersGate(req);
  if (!gate.ok) return gate.response;
  const parsed = parseClaim(await jsonBody(req));
  const o = parsed.ok ? await claimNumber(gate.actor, gate.kind, parsed.value) : parsed.outcome;
  return NextResponse.json(o.body, { status: o.status });
}

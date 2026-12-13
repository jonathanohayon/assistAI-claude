import { NextRequest, NextResponse } from "next/server";

import { connectorNumbersGate } from "@/lib/connectors/numbers-gate";
import { claimNumber, parseClaim } from "@/lib/connectors/numbers";
import { jsonBody } from "@/lib/connectors/route-gate";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

export const dynamic = "force-dynamic";

// POST /api/dashboard/connectors/numbers/claim (B5, behind CONNECTOR_NUMBERS
// then CONNECTORS_WRITE)
//   { e164, country, idempotencyKey (a client UUID), connectorId (REQUIRED),
//     offerToken (REQUIRED: propose's token naming this number, for this
//     account and this connector, < 10 min old; else 400 offer_invalid /
//     offer_expired) }
//   → 201 { phoneNumberId, e164, connectorId, connector, page }: the number is
//   BOUGHT and attached to that connector (the caller's own, live, numberless,
//   created first by B4's POST without a number and tested), atomically: any
//   failure releases the number and leaves the connector numberless.
// The same key + the same connector again → the same result, never a second
// purchase; the same key with another connector → 409 idempotency_conflict.
// Refusals: lib/connectors/numbers.ts claimNumber.
export async function POST(req: NextRequest) {
  const gate = await connectorNumbersGate(req);
  if (!gate.ok) return gate.response;
  // Site guard (lib/api/site-guard.ts, reception + vox only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(gate.actor.userId, ["reception", "vox"]);
  if (siteRefusal) return siteRefusal;
  const parsed = parseClaim(await jsonBody(req));
  const o = parsed.ok ? await claimNumber(gate.actor, gate.kind, parsed.value) : parsed.outcome;
  return NextResponse.json(o.body, { status: o.status });
}

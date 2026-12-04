import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId } from "@/lib/api/auth-guards";
import { emailUnverifiedResponse } from "@/lib/api/verified-gate";
import {
  connectorForRequest,
  decodeCursor,
  isAgentFilterForcedAbsent,
  outcomeForRequest,
  parseLimit,
  parseOutcome,
  parsePeriod,
} from "@/lib/calls/core";
import { listCalls, ownedConnectorId } from "@/lib/calls/query";

// GET /api/dashboard/calls[?since&until&outcome&connectorId&cursor&limit&asUserId] — the tenant's
// inbound calls, newest first, with the period's figures. Shape:
// lib/calls/contract.ts CallListResponse. Read-only: no LLM, no network, no
// write. Tenant-scoped (admins via asUserId, like the other dashboard routes).
export async function GET(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r) return emailUnverifiedResponse();
  if ("forbidden" in r) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const q = req.nextUrl.searchParams;
  const rawCursor = q.get("cursor");
  const cursor = rawCursor ? decodeCursor(rawCursor) : null;
  if (rawCursor && !cursor) return NextResponse.json({ error: "invalid_cursor" }, { status: 400 });
  // A cursor carries its period: the next pages keep the first page's period.
  const period = cursor?.period ?? parsePeriod(q.get("since"), q.get("until"));
  if (!period) return NextResponse.json({ error: "invalid_period" }, { status: 400 });

  // A cursor also carries its outcome filter (absent ?outcome= = no filter).
  const asked = parseOutcome(q.get("outcome"));
  if ("error" in asked) return NextResponse.json({ error: asked.error }, { status: 400 });
  const applied = outcomeForRequest(asked.outcome, cursor);
  if ("error" in applied) return NextResponse.json({ error: applied.error }, { status: 400 });

  // Agent filter (absent = every agent; a cursor carries it like the outcome).
  // Another account's id, an unknown id and a malformed value take the same
  // path: one ownership query, then the same 404 body (no oracle). The
  // test-only seam skips the whole filter (see lib/calls/core.ts).
  const agent = isAgentFilterForcedAbsent()
    ? { connectorId: null }
    : connectorForRequest(q.get("connectorId"), cursor);
  if ("error" in agent) return NextResponse.json({ error: agent.error }, { status: 400 });
  let connectorId: string | null = null;
  if (agent.connectorId !== null) {
    connectorId = await ownedConnectorId(r.userId, agent.connectorId);
    if (!connectorId) return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return NextResponse.json(
    await listCalls({
      userId: r.userId,
      period,
      limit: parseLimit(q.get("limit")),
      cursor,
      outcome: applied.outcome,
      ...(connectorId ? { connectorId } : {}),
    }),
  );
}

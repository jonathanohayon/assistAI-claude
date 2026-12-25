// The gate every connector NUMBER route runs first (B5), SERVER-ONLY:
//   no session → 401; ?asUserId by a non-admin → 403 (resolveTargetUserId);
//   a page opened with another account → 409 account_changed (./expected-account.ts);
//   CONNECTOR_NUMBERS refuses this session → 404 connector_numbers_off;
//   CONNECTORS_WRITE refuses this session → 404 connectors_write_off.
// Nothing is read, searched or bought before both switches allow it.
import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId, sessionIsAdmin } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import type { ProviderKind } from "@/lib/phone/provider";

import { CONNECTOR_NUMBERS_OFF, connectorNumbersMode, connectorNumbersProvider } from "./numbers-switch";
import { accountChangedRefusal } from "./route-gate";
import type { ConnectorActor } from "./write";
import { CONNECTORS_WRITE_OFF, connectorsWriteAllowed, connectorsWriteMode } from "./write-switch";

export async function connectorNumbersGate(
  req: NextRequest,
): Promise<{ ok: true; actor: ConnectorActor; kind: ProviderKind } | { ok: false; response: NextResponse }> {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  if ("unverified" in r) return { ok: false, response: unverifiedRefusal() };
  if ("forbidden" in r) return { ok: false, response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  const changed = accountChangedRefusal(req, r.userId);
  if (changed) return { ok: false, response: changed };
  const isAdmin = await sessionIsAdmin();
  const kind = connectorNumbersProvider(connectorNumbersMode(), isAdmin);
  if (!kind) return { ok: false, response: NextResponse.json(CONNECTOR_NUMBERS_OFF.body, { status: CONNECTOR_NUMBERS_OFF.status }) };
  if (!connectorsWriteAllowed(connectorsWriteMode(), isAdmin)) {
    return { ok: false, response: NextResponse.json(CONNECTORS_WRITE_OFF.body, { status: CONNECTORS_WRITE_OFF.status }) };
  }
  return { ok: true, kind, actor: { userId: r.userId, sessionIsAdmin: isAdmin, viaAsUserId: req.nextUrl.searchParams.has("asUserId") } };
}

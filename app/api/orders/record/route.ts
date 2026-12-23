import { NextRequest, NextResponse } from "next/server";

import { accountTimeZone } from "@/lib/account-timezone";
import { requireInternalSecret } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { outboundCallerUserId } from "@/lib/call-direction";
import { getTenantGoogleClients } from "@/lib/google";
import { classifyGoogleFailure } from "@/lib/google-failure";
import { logEvent } from "@/lib/logger";
import { phoneFields } from "@/lib/event-pii";
import { ensureSheet, forceTextPhone, prependRow } from "@/lib/sheets-helpers";
import { resolveTenantByPhone, resolveTenantByUserId } from "@/lib/tenant";
import { getOrdersSheetId } from "@/lib/tenant-sheets";
import { getTileToggles } from "@/lib/tile-toggles";

// Enregistre une commande/réservation prise par l'agent au téléphone dans le
// Google Sheet "Commandes" du tenant. Appelé par le tool worker `record_order`
// (gated par ordersEnabled dans /api/agent/config). Auth machine-to-machine
// (x-internal-secret) + routing tenant via x-tenant-phone / x-tenant-user-id.
//
// Onglet "Commandes" : date · heure · nom · téléphone · description · centre.

const ORDERS_TAB = "Commandes";
const ORDERS_HEADERS = [
  "date",
  "heure",
  "nom",
  "téléphone",
  "description",
  "centre",
];

export async function POST(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody<{
    name?: string;
    phone?: string;
    description?: string;
    item?: string;
    quantity?: number | string;
    center?: string;
    date?: string;
    time?: string;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;

  // Routing tenant (mêmes headers que les autres tools agent).
  const phoneHeader = req.headers.get("x-tenant-phone");
  const userIdHeader = req.headers.get("x-tenant-user-id");
  // Outbound call (T4): the account id only, never the phone.
  const outboundUserId = outboundCallerUserId(req.headers);
  const tenant =
    outboundUserId !== null
      ? outboundUserId
        ? await resolveTenantByUserId(outboundUserId)
        : null
      : userIdHeader
        ? await resolveTenantByUserId(userIdHeader)
        : phoneHeader
          ? await resolveTenantByPhone(phoneHeader)
          : null;
  if (!tenant) {
    return NextResponse.json({ error: "unknown_tenant" }, { status: 404 });
  }
  const userId = tenant.user.id;

  // Sécurité : on respecte le toggle même si le worker a appelé par erreur.
  const toggles = await getTileToggles(userId);
  if (!toggles.orders) {
    return NextResponse.json({ error: "orders_disabled" }, { status: 403 });
  }

  const clients = await getTenantGoogleClients(userId);
  if (!clients) {
    return NextResponse.json({ error: "google_not_connected" }, { status: 409 });
  }
  const spreadsheetId = await getOrdersSheetId(userId);
  if (!spreadsheetId) {
    return NextResponse.json({ error: "no_orders_sheet" }, { status: 400 });
  }

  // The row's one text cell: quantity and product ALWAYS, then the details.
  const qty =
    b.quantity != null && `${b.quantity}`.trim() ? `${b.quantity}× ` : "";
  const product = `${qty}${(b.item ?? "").trim()}`.trim();
  const details = (b.description ?? "").trim();
  const description =
    [product, details === product || details === (b.item ?? "").trim() ? "" : details].filter(Boolean).join(" · ") ||
    "Commande";
  const name = (b.name ?? "").trim() || "Client";
  const phone = (b.phone ?? phoneHeader ?? "").trim();

  const nowLocal = new Date().toLocaleString("fr-FR", {
    timeZone: accountTimeZone({ id: userId, timeZone: clients.timeZone }),
  });
  const [datePart, timePart] = nowLocal.split(" ");
  const date = (b.date ?? "").trim() || datePart || "";
  const time = (b.time ?? "").trim() || (timePart ?? "").slice(0, 5);

  try {
    const tabId = await ensureSheet({
      sheets: clients.sheets,
      spreadsheetId,
      title: ORDERS_TAB,
      headers: ORDERS_HEADERS,
    });
    await prependRow({
      sheets: clients.sheets,
      spreadsheetId,
      sheetId: tabId,
      sheetTitle: ORDERS_TAB,
      newRow: [
        date,
        time,
        name,
        forceTextPhone(phone),
        description,
        (b.center ?? "").trim(),
      ],
    });
    await logEvent({
      source: "sheets",
      event: "order_recorded",
      message: `Commande enregistrée : ${name} · ${description}`,
      userId,
      metadata: { name, ...phoneFields("phone", phone), description, center: b.center },
    });
    return NextResponse.json({ success: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "orders_sheet_error";
    await logEvent({
      source: "sheets",
      event: "order_failed",
      message: `Enregistrement commande échoué : ${msg.slice(0, 200)}`,
      level: "error",
      userId,
      // outcome (W2): classified from the status / reason code of the error, never its text.
      metadata: { error: msg, outcome: classifyGoogleFailure(err, "sheet") },
    });
    // The wire carries a fixed code, never Google's text: the only caller is
    // the worker (internal secret), whose record_order tool cancels the body
    // unread on any non-2xx (worker tools/orders.ts:67-71). The scrubbed
    // detail goes to the server log + the admin-only safe_error_detail event.
    return safeErrorResponse({ code: "internal", route: "orders/record", error: err, userId, source: "sheets", status: 500 });
  }
}

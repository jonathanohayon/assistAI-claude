import { NextRequest, NextResponse } from "next/server";

import { accountTimeZone } from "@/lib/account-timezone";
import { requireInternalSecret } from "@/lib/api/auth-guards";
import { AGENT_CALLER_UNAUTHORIZED_BODY, resolveAgentCallerGoogle } from "@/lib/google";
import { classifyGoogleFailure } from "@/lib/google-failure";
import { logEvent } from "@/lib/logger";
import { callerFields } from "@/lib/event-pii";
import {
  ensureSheet,
  forceTextPhone,
  prependRow,
} from "@/lib/sheets-helpers";

const APPELS_SHEET_TITLE = "Appels";
const APPELS_HEADERS = [
  "Date",
  "Heure",
  "Caller",
  "Numéro",
  "Durée",
  "Type",
  "Résumé",
];

// Push un récap d'appel au TOP de la sheet "Appels" (le plus récent en haut).
// Appelé par /api/calls/end après un appel terminé. Insertion en row 2 via
// insertDimension → pas besoin de tri post-hoc.
//
// Body JSON :
//   { fromNumber, callerName?, durationSeconds?, type?, summary? }
//
// Auth : INTERNAL_SECRET + x-tenant-phone (même pattern que les calendar tools).
export async function POST(req: NextRequest) {
  const guard = requireInternalSecret(req);
  if (!guard.ok) return guard.response;

  // body optionnel : tous les champs sont facultatifs (cellules vides).
  const body = (await req.json().catch(() => ({}))) as {
    fromNumber?: string;
    callerName?: string;
    durationSeconds?: number;
    type?: string;
    summary?: string;
  };

  const caller = await resolveAgentCallerGoogle(req);
  if (caller.mode === "anonymous") {
    // Unreachable behind requireInternalSecret; kept so no path can use a client.
    return NextResponse.json(AGENT_CALLER_UNAUTHORIZED_BODY, { status: 401 });
  }
  if (caller.mode === "user_no_google") {
    return NextResponse.json(
      { error: "Google Sheet non connecté pour ce compte." },
      { status: 409 },
    );
  }
  if (caller.mode === "unknown_tenant") {
    return NextResponse.json(
      { error: `Tenant inconnu pour ${caller.dialedPhone || "(numéro absent)"}` },
      { status: 404 },
    );
  }
  if (!caller.sheetId) {
    return NextResponse.json(
      { error: "Aucun Google Sheet configuré pour ce compte." },
      { status: 500 },
    );
  }
  const spreadsheetId = caller.sheetId;

  // Format date/heure en France pour lisibilité par le proprio.
  const now = new Date();
  const timeZone = accountTimeZone({ id: caller.userId, timeZone: caller.timeZone });
  const date = now.toLocaleDateString("fr-FR", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const heure = now.toLocaleTimeString("fr-FR", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  });

  // Durée formatée mm:ss (ex: "3:42") quand fournie.
  const dur = body.durationSeconds;
  const durFormatted =
    typeof dur === "number" && dur > 0
      ? `${Math.floor(dur / 60)}:${String(dur % 60).padStart(2, "0")}`
      : "";

  const newRow = [
    date,
    heure,
    body.callerName ?? "",
    forceTextPhone(body.fromNumber ?? ""),
    durFormatted,
    body.type ?? "",
    body.summary ?? "",
  ];

  try {
    const sheetId = await ensureSheet({
      sheets: caller.sheets,
      spreadsheetId,
      title: APPELS_SHEET_TITLE,
      headers: APPELS_HEADERS,
    });

    await prependRow({
      sheets: caller.sheets,
      spreadsheetId,
      sheetId,
      sheetTitle: APPELS_SHEET_TITLE,
      newRow,
    });

    await logEvent({
      source: "sheets",
      event: "call_log_added",
      message: `Appel loggé dans Sheets : ${body.callerName || "?"}`,
      // The caller's data belongs to the account: an events row without a
      // user_id is reached by neither scrub (#706 at deletion, #708 orphans).
      userId: caller.mode === "tenant" ? caller.userId : null,
      metadata: {
        ...callerFields(body.fromNumber),
        callerName: body.callerName,
        type: body.type,
        durationSeconds: body.durationSeconds,
      },
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erreur Sheets";
    // A closed code (lib/google-failure.ts), never the error's text: Google's
    // message may quote the request (the caller's name, number, address).
    const outcome = classifyGoogleFailure(err, "sheet");
    await logEvent({
      source: "sheets",
      event: "call_log_failed",
      message: `Push appel échoué : ${outcome}`,
      level: "error",
      userId: caller.mode === "tenant" ? caller.userId : null,
      metadata: { ...callerFields(body.fromNumber), outcome },
    });
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

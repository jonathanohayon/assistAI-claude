import { NextRequest, NextResponse } from "next/server";

import { resolveScopeUserId } from "@/lib/admin-impersonate";
import { requireSession } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { emailSenderConfigured } from "@/lib/email-sender";
import { logEvent } from "@/lib/logger";
import { ownerRecapEmailView } from "@/lib/owner-recap-email";
import { loadOwnerRecapEmail, saveOwnerRecapEmail } from "@/lib/owner-recap-email-store";
import { loadContactForCode } from "@/lib/contact-code-store";
import { RECAP_EMAIL_KIND, recapEmailConfirmationView } from "@/lib/recap-email-code/policy";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

// GET /api/dashboard/notifications/email[?asUserId=<uuid>]
// PUT /api/dashboard/notifications/email[?asUserId=<uuid>]
//   body: { ownerRecapEmail?: string | null, ownerRecapEmailEnabled?: boolean }
//
// The owner's post-call recap by email: an address and an ON/OFF switch
// (default OFF). The tenant's own account, or an admin on a tenant via
// ?asUserId. Nothing here is admin-only. A field absent from the PUT body
// keeps its stored value; `ownerRecapEmail: ""` (or null) clears the address.
//
// `senderConfigured` (GET only): an email sender is set up, so the recap can
// actually be sent. A boolean only: no configuration name, value or address.
// While it is false, a PUT that CHANGES the switch to ON is refused (409);
// turning it OFF, saving the address and an unchanged re-send still pass.
//
// `recapEmailConfirmation` (GET only, verified contacts N2): the state of the
// SAVED address, { state: "confirmed" | "unconfirmed", at? }, null when no
// address is saved; never a code. Sending and typing the code:
// ./code and ./confirm (lib/recap-email-code/handler.ts).
//
// Responses:
//   200 GET { ownerRecapEmail, ownerRecapEmailEnabled, senderConfigured, recapEmailConfirmation }
//   200 PUT { ownerRecapEmail, ownerRecapEmailEnabled, changedFields }
//   400 { error: "invalid_email" | "invalid_boolean", fields: [field] } · 400 { error: "invalid_json" }
//   409 { error: "sender_not_configured", field: "ownerRecapEmailEnabled" }  (nothing written)
//   401 not signed in · 403 asUserId by a non-admin · 404 no agent config
async function scope(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return { response: guard.response };
  const s = await resolveScopeUserId({
    sessionUserId: guard.userId,
    asUserId: req.nextUrl.searchParams.get("asUserId"),
  });
  if ("forbidden" in s) return { response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  return { userId: s.userId, sessionUserId: guard.userId };
}

export async function GET(req: NextRequest) {
  const s = await scope(req);
  if ("response" in s) return s.response;
  const settings = await loadOwnerRecapEmail(s.userId);
  if (!settings) return NextResponse.json({ error: "no_config" }, { status: 404 });
  const contact = await loadContactForCode(s.userId, RECAP_EMAIL_KIND);
  return NextResponse.json({
    ...ownerRecapEmailView(settings, emailSenderConfigured()),
    recapEmailConfirmation: contact ? recapEmailConfirmationView(contact.value, contact.record) : null,
  });
}

export async function PUT(req: NextRequest) {
  const s = await scope(req);
  if ("response" in s) return s.response;
  // Site guard (lib/api/site-guard.ts, reception + vox only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(s.userId, ["reception", "vox"]);
  if (siteRefusal) return siteRefusal;
  const parsed = await parseJsonBody<Record<string, unknown>>(req);
  if (!parsed.ok) return parsed.response;
  const result = await saveOwnerRecapEmail(s.userId, parsed.data, { senderConfigured: emailSenderConfigured() });
  if (result.status === 200 && result.body.changedFields.length > 0) {
    // No address in the event: field names only.
    await logEvent({
      source: "web",
      event: "owner_recap_email_updated",
      message: `Owner recap email settings updated (${result.body.changedFields.join(", ")})`,
      userId: s.userId,
      metadata: { changedFields: result.body.changedFields, by: s.sessionUserId === s.userId ? "owner" : "admin" },
    });
  }
  return NextResponse.json(result.body, { status: result.status });
}

import { NextResponse } from "next/server";

import { publicSupportContact } from "@/lib/public-support-contact";

// GET /api/public/support-contact?site=reception|leads&locale=fr|en|he — PUBLIC,
// no auth. The support WhatsApp link for the PRERENDERED landings, read per
// request from SUPPORT_WHATSAPP (lib/public-support-contact.ts), so a changed
// value shows without a rebuild. Same pattern as /api/public/plan-pricing.
export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const url = new URL(req.url);
  const a = publicSupportContact(url.searchParams.get("site"), url.searchParams.get("locale"));
  return NextResponse.json(a.body, { status: a.status, headers: { "Cache-Control": a.cacheControl } });
}

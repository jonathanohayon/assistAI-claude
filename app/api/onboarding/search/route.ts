import { NextRequest, NextResponse } from "next/server";

import { requireSession } from "@/lib/api/auth-guards";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { countryOpen, requestedCountry } from "@/lib/phone/number-country";
import { searchAvailableNumbers } from "@/lib/twilio-numbers";

// GET /api/onboarding/search?country=US&area=212&limit=5
// Returns a list of available numbers the user can pick from.
export async function GET(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;

  const country = requestedCountry(req.nextUrl.searchParams.get("country"));
  if (!country) return NextResponse.json({ error: "country_required" }, { status: 400 });
  if (!countryOpen(country)) return NextResponse.json({ error: "country_not_open" }, { status: 409 });
  const area = req.nextUrl.searchParams.get("area")?.trim() || undefined;
  const limit = Math.min(
    Math.max(Number(req.nextUrl.searchParams.get("limit") ?? "5"), 1),
    20,
  );

  try {
    const numbers = await searchAvailableNumbers({
      countryCode: country,
      areaCode: area,
      limit,
      voiceEnabled: true,
    });
    return NextResponse.json({ numbers, countryCode: country });
  } catch (e) {
    // Code only on the wire (lib/api/safe-error.ts): the supplier's text and
    // env names go to the scrubbed log + the admin-only event.
    return safeErrorResponse({ code: "number_search_failed", route: "onboarding/search", error: e, userId: guard.userId });
  }
}

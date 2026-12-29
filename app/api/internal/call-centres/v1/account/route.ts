import { requireAccount } from "@/lib/call-centres-api/account";
import { answer } from "@/lib/call-centres-api/answers";
import { callCentresRoute } from "@/lib/call-centres-api/gate";

// GET /api/internal/call-centres/v1/account   (x-cc-secret, x-cc-session)
// 200 { id, email, displayName, locale, timeZone, country } · 401 signed_out.
// The answers common to every route: lib/call-centres-api/gate.ts.
export const GET = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  return acting.ok ? answer(acting.account) : acting.response;
});

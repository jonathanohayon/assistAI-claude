import { requireAccount } from "@/lib/call-centres-api/account";
import { answer } from "@/lib/call-centres-api/answers";
import { callCentresRoute } from "@/lib/call-centres-api/gate";
import { renewedSession } from "@/lib/call-centres-api/session-token";

// POST /api/internal/call-centres/v1/auth/renew   (x-cc-secret, x-cc-session)
// 200 { session, expiresAt } · 401 signed_out. The same session with a later
// expiry, never past 12 h after its sign-in. No body is read.
export const POST = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  return acting.ok ? answer(renewedSession(acting.claims)) : acting.response;
});

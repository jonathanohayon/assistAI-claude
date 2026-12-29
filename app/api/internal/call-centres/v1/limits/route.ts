import { requireAccount } from "@/lib/call-centres-api/account";
import { answer } from "@/lib/call-centres-api/answers";
import { callCentresRoute } from "@/lib/call-centres-api/gate";
import { readLimits } from "@/lib/call-centres-api/reads";

// GET /api/internal/call-centres/v1/limits   (x-cc-secret, x-cc-session)
// 200 { limits } · 401 signed_out · 409 account_changed.
export const GET = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  return acting.ok ? answer({ limits: await readLimits(acting.account.id) }) : acting.response;
});

import { requireAccount } from "@/lib/call-centres-api/account";
import { answer } from "@/lib/call-centres-api/answers";
import { callCentresRoute } from "@/lib/call-centres-api/gate";
import { OPTIONS } from "@/lib/call-centres-api/options";

// GET /api/internal/call-centres/v1/options   (x-cc-secret, x-cc-session)
// 200 { options } · 401 signed_out · 409 account_changed.
export const GET = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  return acting.ok ? answer({ options: OPTIONS }) : acting.response;
});

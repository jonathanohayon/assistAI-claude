import { requireAccount } from "@/lib/call-centres-api/account";
import { answer } from "@/lib/call-centres-api/answers";
import { callCentresRoute } from "@/lib/call-centres-api/gate";
import { readPath } from "@/lib/call-centres-api/reads";

// GET /api/internal/call-centres/v1/path   (x-cc-secret, x-cc-session)
// 200 { path } · 401 signed_out · 409 account_changed.
export const GET = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  return acting.ok ? answer({ path: await readPath(acting.account.id) }) : acting.response;
});

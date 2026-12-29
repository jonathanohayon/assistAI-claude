import { requireAccount } from "@/lib/call-centres-api/account";
import { answer, invalidRequest } from "@/lib/call-centres-api/answers";
import { campaignPageOf } from "@/lib/call-centres-api/campaign-page";
import { listCampaigns } from "@/lib/call-centres-api/campaigns";
import { callCentresRoute } from "@/lib/call-centres-api/gate";

// GET /api/internal/call-centres/v1/campaigns?limit=   (x-cc-secret, x-cc-session)
// limit: 1 to 200. Then cursor (the nextCursor of the page before) or from (a
// position, 0 = the newest), and state (draft, running, paused, finished).
// 200 { items, nextCursor, total } · 400 invalid_request · 401 signed_out ·
// 409 account_changed.
export const GET = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const page = campaignPageOf(req.nextUrl.searchParams);
  const list = page && (await listCampaigns(acting.account.id, page));
  return list ? answer(list) : invalidRequest();
});

import { requireAccount } from "@/lib/call-centres-api/account";
import { answer, nothingThere } from "@/lib/call-centres-api/answers";
import { readCampaign } from "@/lib/call-centres-api/campaigns";
import { callCentresRoute } from "@/lib/call-centres-api/gate";
import { isUuid } from "@/lib/uuid";

// GET /api/internal/call-centres/v1/campaigns/{id}   (x-cc-secret, x-cc-session)
// 200 { campaign } · 401 signed_out · 404 not_found · 409 account_changed.
export const GET = callCentresRoute<{ id: string }>(async (req, { id }) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const campaign = isUuid(id) ? await readCampaign(acting.account.id, id) : null;
  return campaign ? answer({ campaign }) : nothingThere();
});

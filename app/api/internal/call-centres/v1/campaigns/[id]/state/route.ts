import { requireAccount } from "@/lib/call-centres-api/account";
import { invalidRequest, nothingThere } from "@/lib/call-centres-api/answers";
import { writtenAnswer } from "@/lib/call-centres-api/campaign-answers";
import { changeCampaignState, isCampaignAction } from "@/lib/call-centres-api/campaign-writes";
import { callCentresRoute, readJsonObject } from "@/lib/call-centres-api/gate";
import { isUuid } from "@/lib/uuid";

// POST /api/internal/call-centres/v1/campaigns/{id}/state   (x-cc-secret, x-cc-session, x-cc-expected-account)
// Body: { action }: start, pause, resume, confirm or finish.
// 200 { campaign } · 400 invalid_request · 401 signed_out · 404 not_found ·
// 409 account_changed, invalid_transition, then activation_needed.
export const POST = callCentresRoute(async (req, { id }: { id: string }) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const read = await readJsonObject(req);
  if (!read.ok) return read.response;
  const { action } = read.body;
  if (!isCampaignAction(action)) return invalidRequest();
  return isUuid(id) ? writtenAnswer(await changeCampaignState(acting.account.id, id, action)) : nothingThere();
});

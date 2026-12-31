import { requireAccount } from "@/lib/call-centres-api/account";
import { isObject } from "@/lib/call-centres-api/agent-input";
import { answer, invalidRequest, nothingThere } from "@/lib/call-centres-api/answers";
import { writtenAnswer } from "@/lib/call-centres-api/campaign-answers";
import { MAX_CAMPAIGN_BODY_BYTES } from "@/lib/call-centres-api/campaign-input";
import { updateCampaign } from "@/lib/call-centres-api/campaign-writes";
import { readCampaign } from "@/lib/call-centres-api/campaigns";
import { callCentresRoute, readJsonObject } from "@/lib/call-centres-api/gate";
import { isUuid } from "@/lib/uuid";

// GET /api/internal/call-centres/v1/campaigns/{id}   (x-cc-secret, x-cc-session)
// 200 { campaign } · 401 signed_out · 404 not_found · 409 account_changed.
export const GET = callCentresRoute(async (req, { id }: { id: string }) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const campaign = isUuid(id) ? await readCampaign(acting.account.id, id) : null;
  return campaign ? answer({ campaign }) : nothingThere();
});

// POST /api/internal/call-centres/v1/campaigns/{id}   (x-cc-secret, x-cc-session, x-cc-expected-account)
// Body: { campaign }, its settings whole.
// 200 { campaign } · 400 as for a new one · 401 signed_out · 404 not_found ·
// 409 account_changed, pause_to_edit (running) or not_editable (finished).
export const POST = callCentresRoute(async (req, { id }: { id: string }) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const read = await readJsonObject(req, MAX_CAMPAIGN_BODY_BYTES);
  if (!read.ok) return read.response;
  const { campaign } = read.body;
  if (!isObject(campaign)) return invalidRequest();
  return isUuid(id) ? writtenAnswer(await updateCampaign(acting.account.id, id, campaign)) : nothingThere();
});

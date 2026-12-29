import { requireAccount } from "@/lib/call-centres-api/account";
import { answer, invalidRequest } from "@/lib/call-centres-api/answers";
import { isObject } from "@/lib/call-centres-api/agent-input";
import { writtenAnswer } from "@/lib/call-centres-api/campaign-answers";
import { MAX_CAMPAIGN_BODY_BYTES } from "@/lib/call-centres-api/campaign-input";
import { campaignPageOf } from "@/lib/call-centres-api/campaign-page";
import { createCampaign } from "@/lib/call-centres-api/campaign-writes";
import { listCampaigns } from "@/lib/call-centres-api/campaigns";
import { callCentresRoute, readJsonObject } from "@/lib/call-centres-api/gate";
import { isUuid } from "@/lib/uuid";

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

// POST /api/internal/call-centres/v1/campaigns   (x-cc-secret, x-cc-session, x-cc-expected-account)
// Body: { campaign, requestId }. requestId, a UUID, becomes the campaign's id
// in lowercase: sent again, it gives back the campaign it made.
// 200 { campaign } · 400 invalid_request, invalid_campaign, invalid_time_zone,
// outside_legal_hours or too_many_fields · 401 signed_out · 409 account_changed.
export const POST = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const read = await readJsonObject(req, MAX_CAMPAIGN_BODY_BYTES);
  if (!read.ok) return read.response;
  const { campaign, requestId } = read.body;
  if (!isObject(campaign) || !isUuid(requestId)) return invalidRequest();
  return writtenAnswer(await createCampaign(acting.account.id, requestId, campaign));
});

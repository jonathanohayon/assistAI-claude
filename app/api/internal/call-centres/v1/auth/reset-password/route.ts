import { answer, invalidRequest, refusalOf } from "@/lib/call-centres-api/answers";
import { newPasswordIn } from "@/lib/call-centres-api/fields";
import { callCentresRoute, readJsonObject, visitorHeaders } from "@/lib/call-centres-api/gate";
import { onCallCentresSite } from "@/lib/call-centres-api/site";
import { handleResetConfirm } from "@/lib/password-reset/confirm";
import { resetConfirmDeps } from "@/lib/password-reset/deps";
import { clientIp } from "@/lib/rate-limit";

// POST /api/internal/call-centres/v1/auth/reset-password   (x-cc-secret, x-cc-visitor-ip)
// Body: { token, password }. 200 {}: every earlier session is over, and the
// new password signs in · 400 too_short, invalid_token, invalid_request ·
// 429 rate_limited.
export const POST = callCentresRoute(async (req) => {
  const visitor = visitorHeaders(req);
  if (!visitor.ok) return visitor.response;
  const read = await readJsonObject(req);
  if (!read.ok) return read.response;
  const password = newPasswordIn(read.body);
  if (password === null) return invalidRequest();

  const body = { token: read.body.token, newPassword: password };
  const r = await handleResetConfirm(body, clientIp(visitor.handed), onCallCentresSite(resetConfirmDeps));
  return refusalOf(r) ?? answer({});
});

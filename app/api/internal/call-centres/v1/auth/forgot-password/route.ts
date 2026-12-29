import { answer, refusalOf, unavailable } from "@/lib/call-centres-api/answers";
import { addressIn } from "@/lib/call-centres-api/fields";
import { callCentresRoute, readJsonObject, visitorHeaders } from "@/lib/call-centres-api/gate";
import { mailReady } from "@/lib/call-centres-api/mail";
import { onCallCentresSite } from "@/lib/call-centres-api/site";
import { resetRequestDeps } from "@/lib/password-reset/deps";
import { handleResetRequest } from "@/lib/password-reset/request";
import { clientIp } from "@/lib/rate-limit";

// POST /api/internal/call-centres/v1/auth/forgot-password   (x-cc-secret, x-cc-visitor-ip)
// Body: { email }. 200 {}, the same for every address · 400 invalid_email ·
// 429 rate_limited · 503 unavailable when no e-mail can be sent.
export const POST = callCentresRoute(async (req) => {
  const visitor = visitorHeaders(req);
  if (!visitor.ok) return visitor.response;
  const read = await readJsonObject(req);
  if (!read.ok) return read.response;
  if (!(await mailReady("password reset request"))) return unavailable();

  const r = await handleResetRequest({ email: addressIn(read.body) }, clientIp(visitor.handed), onCallCentresSite(resetRequestDeps));
  return refusalOf(r) ?? answer({});
});

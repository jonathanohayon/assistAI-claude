import { answer, refusalOf, unavailable } from "@/lib/call-centres-api/answers";
import { addressIn } from "@/lib/call-centres-api/fields";
import { callCentresRoute, readJsonObject, visitorHeaders } from "@/lib/call-centres-api/gate";
import { mailReady } from "@/lib/call-centres-api/mail";
import { onCallCentresSite } from "@/lib/call-centres-api/site";
import { resendDeps } from "@/lib/verification-limits/deps";
import { handleResendCode } from "@/lib/verification-limits/resend";

// POST /api/internal/call-centres/v1/auth/resend-code   (x-cc-secret, x-cc-visitor-ip)
// Body: { email }. 200 {}, the same for every address, a wrong one included ·
// 429 rate_limited · 503 unavailable when no e-mail can be sent.
export const POST = callCentresRoute(async (req) => {
  const visitor = visitorHeaders(req);
  if (!visitor.ok) return visitor.response;
  const read = await readJsonObject(req);
  if (!read.ok) return read.response;
  if (!(await mailReady("verification code resend"))) return unavailable();

  const r = await handleResendCode({ body: { email: addressIn(read.body) }, headers: visitor.handed }, onCallCentresSite(resendDeps));
  return refusalOf(r) ?? answer({});
});

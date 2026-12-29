import { answer, refusalOf } from "@/lib/call-centres-api/answers";
import { addressIn } from "@/lib/call-centres-api/fields";
import { callCentresRoute, readJsonObject, visitorHeaders } from "@/lib/call-centres-api/gate";
import { onCallCentresSite } from "@/lib/call-centres-api/site";
import { verifyDeps } from "@/lib/verification-limits/deps";
import { handleVerifyCode } from "@/lib/verification-limits/verify";

// POST /api/internal/call-centres/v1/auth/verify-code   (x-cc-secret, x-cc-visitor-ip)
// Body: { email, code }. 200 { setup }, for auth/set-password: one use, 10
// minutes · 400 invalid_code, the same for a wrong code and an address without
// one · 429 rate_limited.
export const POST = callCentresRoute(async (req) => {
  const visitor = visitorHeaders(req);
  if (!visitor.ok) return visitor.response;
  const read = await readJsonObject(req);
  if (!read.ok) return read.response;

  const body = { email: addressIn(read.body), code: read.body.code };
  const r = await handleVerifyCode({ body, headers: visitor.handed }, onCallCentresSite(verifyDeps));
  return refusalOf(r) ?? answer({ setup: r.body.setup });
});

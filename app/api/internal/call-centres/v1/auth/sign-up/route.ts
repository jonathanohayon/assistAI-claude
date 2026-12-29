import { answer, rateLimited, unavailable } from "@/lib/call-centres-api/answers";
import { addressIn } from "@/lib/call-centres-api/fields";
import { callCentresRoute, readJsonObject, visitorHeaders } from "@/lib/call-centres-api/gate";
import { mailReady } from "@/lib/call-centres-api/mail";
import { onCallCentresSite } from "@/lib/call-centres-api/site";
import { clientIp } from "@/lib/rate-limit";
import { signupDeps } from "@/lib/verification-limits/deps";
import { signupWithEmail } from "@/lib/verification-limits/signup";

// POST /api/internal/call-centres/v1/auth/sign-up   (x-cc-secret, x-cc-visitor-ip)
// Body: { email, locale: "fr" | "en" } (fr for anything else). 200 {}, the
// same for every address: what follows is in the e-mail it gets · 400
// invalid_email · 429 rate_limited · 503 unavailable when no e-mail can be sent.
export const POST = callCentresRoute(async (req) => {
  const visitor = visitorHeaders(req);
  if (!visitor.ok) return visitor.response;
  const read = await readJsonObject(req);
  if (!read.ok) return read.response;
  if (!(await mailReady("sign-up"))) return unavailable();

  const outcome = await signupWithEmail(
    { email: addressIn(read.body), locale: read.body.locale === "en" ? "en" : "fr", ip: clientIp(visitor.handed) },
    onCallCentresSite(signupDeps),
  );
  if (outcome.ok) return answer({});
  if (outcome.error === "invalid") return answer({ error: "invalid_email" }, 400);
  return outcome.error === "rate_limited" ? rateLimited() : unavailable();
});

import { answer } from "@/lib/call-centres-api/answers";
import { endSession } from "@/lib/call-centres-api/ended-sessions";
import { callCentresRoute } from "@/lib/call-centres-api/gate";
import { readSession, SESSION_MAX_MS, sessionClock } from "@/lib/call-centres-api/session-token";

// POST /api/internal/call-centres/v1/auth/sign-out   (x-cc-secret, x-cc-session)
// 200 {}: the session and all its renewed copies are over, or already were.
// 503 when that could not be recorded. No body is read.
export const POST = callCentresRoute(async (req) => {
  const reading = readSession(req.headers.get("x-cc-session"));
  // An expired token may have a renewed copy still alive, until 12 h after
  // the sign-in. A token we did not sign writes nothing.
  if (reading.state !== "invalid" && sessionClock.now() < reading.claims.signedInAt + SESSION_MAX_MS) {
    await endSession(reading.claims.sessionId);
  }
  return answer({});
});

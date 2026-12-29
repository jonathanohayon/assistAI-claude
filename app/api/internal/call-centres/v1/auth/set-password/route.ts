import { openSession } from "@/lib/call-centres-api/account";
import { answer, invalidRequest, refusalOf } from "@/lib/call-centres-api/answers";
import { newPasswordIn } from "@/lib/call-centres-api/fields";
import { callCentresRoute, readJsonObject, visitorHeaders } from "@/lib/call-centres-api/gate";
import type { IssuedSession } from "@/lib/call-centres-api/session-token";
import { onCallCentresSite } from "@/lib/call-centres-api/site";
import { setPasswordDeps } from "@/lib/verification-limits/deps";
import { handleSetPassword } from "@/lib/verification-limits/set-password";

// POST /api/internal/call-centres/v1/auth/set-password   (x-cc-secret, x-cc-visitor-ip)
// Body: { setup, password }. 200 { session, expiresAt }, or { session: null }
// when the account is ready but not signed in: it signs in with that password ·
// 400 too_short, invalid_setup, invalid_request · 429 rate_limited.
export const POST = callCentresRoute(async (req) => {
  const visitor = visitorHeaders(req);
  if (!visitor.ok) return visitor.response;
  const read = await readJsonObject(req);
  if (!read.ok) return read.response;
  const password = newPasswordIn(read.body);
  if (password === null) return invalidRequest();

  const deps = onCallCentresSite(setPasswordDeps);
  // Of this request only: the hash that is set, and the session bound to it.
  let hash = "";
  let session: IssuedSession | null = null;
  const r = await handleSetPassword(
    { body: { setup: read.body.setup, password }, headers: visitor.handed },
    {
      ...deps,
      hashPassword: async (p) => (hash = await deps.hashPassword(p)),
      startSession: async (userId) => (session = await openSession(userId, hash)) !== null,
    },
  );
  return refusalOf(r) ?? answer(session ?? { session: null });
});

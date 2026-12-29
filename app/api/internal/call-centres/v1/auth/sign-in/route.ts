import { credentialsAuthorize } from "@/lib/auth/credentials-authorize";
import { credentialsDeps } from "@/lib/auth/credentials-deps";
import { passwordFingerprint } from "@/lib/auth/password-fingerprint";
import { isSignInRateLimited } from "@/lib/auth/sign-in-limit";
import { accountOfSession, signInAccount } from "@/lib/call-centres-api/account";
import { answer, invalidCredentials, invalidRequest, rateLimited } from "@/lib/call-centres-api/answers";
import { callCentresRoute, readJsonObject, visitorHeaders } from "@/lib/call-centres-api/gate";
import { newSession, readSession } from "@/lib/call-centres-api/session-token";
import { onCallCentresSite } from "@/lib/call-centres-api/site";

// POST /api/internal/call-centres/v1/auth/sign-in   (x-cc-secret, x-cc-visitor-ip)
// Body: { email, password }. 200 { session, expiresAt } · 401
// invalid_credentials, the same for an unknown address, a wrong password and
// an account that may not sign in · 429 rate_limited · 400 invalid_request.
// The rules and limits are the shared sign-in's (lib/auth/credentials-authorize.ts).
export const POST = callCentresRoute(async (req) => {
  const visitor = visitorHeaders(req);
  if (!visitor.ok) return visitor.response;
  const read = await readJsonObject(req);
  if (!read.ok) return read.response;
  const { email, password } = read.body;
  if (typeof email !== "string" || typeof password !== "string") return invalidRequest();

  // A NUL character is in no address and no password accepted here: it reads
  // as an unknown address, counted as one.
  const hasNul = `${email}${password}`.includes("\0");
  // The row whose hash is compared: the session is bound to that hash, never
  // to one read again after the compare.
  const compared: { row?: Awaited<ReturnType<typeof signInAccount>> } = {};
  let user: { id: string } | null;
  try {
    user = await credentialsAuthorize(
      { email, password },
      { ...onCallCentresSite(credentialsDeps), findUser: async (address) => (compared.row = hasNul ? null : await signInAccount(address)) },
      { headers: visitor.handed },
    );
  } catch (e) {
    if (isSignInRateLimited(e)) return rateLimited();
    throw e;
  }
  const hash = compared.row?.passwordHash;
  if (!user || !hash) return invalidCredentials();

  const issued = newSession(user.id, passwordFingerprint(hash));
  // Only a session the other routes would accept is handed out.
  const reading = readSession(issued.session);
  if (reading.state !== "live" || !(await accountOfSession(reading.claims))) return invalidCredentials();
  return answer(issued);
});

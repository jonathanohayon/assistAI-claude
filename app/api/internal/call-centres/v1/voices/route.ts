import { requireAccount } from "@/lib/call-centres-api/account";
import { LANGUAGES } from "@/lib/call-centres-api/agent-input";
import { answer, invalidRequest } from "@/lib/call-centres-api/answers";
import { callCentresRoute } from "@/lib/call-centres-api/gate";
import { VOICES } from "@/lib/call-centres-api/voices";

// GET /api/internal/call-centres/v1/voices?language=fr|en   (x-cc-secret, x-cc-session)
// 200 { voices } · 401 signed_out · 409 account_changed · 400 invalid_request
// for any other language, none, or more than one.
export const GET = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const [language, ...more] = req.nextUrl.searchParams.getAll("language");
  if (more.length > 0 || !LANGUAGES.some((l) => l === language)) return invalidRequest();
  return answer({ voices: VOICES });
});

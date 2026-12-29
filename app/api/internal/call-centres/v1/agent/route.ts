import { requireAccount } from "@/lib/call-centres-api/account";
import { readAgent, saveAgent } from "@/lib/call-centres-api/agent";
import { checkAgentInput, MAX_AGENT_BODY_BYTES } from "@/lib/call-centres-api/agent-input";
import { answer, invalidRequest, signedOut } from "@/lib/call-centres-api/answers";
import { callCentresRoute, readJsonObject } from "@/lib/call-centres-api/gate";

// GET /api/internal/call-centres/v1/agent   (x-cc-secret, x-cc-session)
// 200 { agent }, null when none is saved yet · 401 signed_out.
export const GET = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  return answer({ agent: await readAgent(acting.account.id) });
});

// POST /api/internal/call-centres/v1/agent   (x-cc-secret, x-cc-session, x-cc-expected-account)
// Body: { agent, pausing }. The whole agent: it replaces the one saved before.
// 200 { agent } as it now reads · 401 signed_out · 409 account_changed · 400
// invalid_request, or one of AgentRefusal's codes (question_invalid comes with
// `question`, its place from 1).
// `pausing` (a whole number or null): how many running campaigns the caller
// expects this save to pause. A save pauses none, so it is only checked.
export const POST = callCentresRoute(async (req) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const read = await readJsonObject(req, MAX_AGENT_BODY_BYTES);
  if (!read.ok) return read.response;
  const { agent, pausing } = read.body;
  if (!agent || typeof agent !== "object" || Array.isArray(agent)) return invalidRequest();
  if (pausing !== null && !(Number.isSafeInteger(pausing) && (pausing as number) >= 0)) return invalidRequest();

  const check = checkAgentInput(agent as Record<string, unknown>);
  if (!check.ok) {
    const { code, ...where } = check.refusal;
    return answer({ error: code, ...where }, 400);
  }
  const saved = await saveAgent(acting.account.id, check.value);
  return saved ? answer({ agent: saved }) : signedOut();
});

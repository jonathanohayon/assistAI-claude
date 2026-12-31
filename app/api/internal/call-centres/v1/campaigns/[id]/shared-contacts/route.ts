import { requireAccount } from "@/lib/call-centres-api/account";
import { answer, nothingThere } from "@/lib/call-centres-api/answers";
import { readSharedContacts } from "@/lib/call-centres-api/campaigns";
import { callCentresRoute } from "@/lib/call-centres-api/gate";
import { isUuid } from "@/lib/uuid";

// GET /api/internal/call-centres/v1/campaigns/{id}/shared-contacts   (x-cc-secret, x-cc-session)
// 200 { sharedContacts } · 401 signed_out · 404 not_found · 409 account_changed.
export const GET = callCentresRoute(async (req, { id }: { id: string }) => {
  const acting = await requireAccount(req);
  if (!acting.ok) return acting.response;
  const sharedContacts = isUuid(id) ? await readSharedContacts(acting.account.id, id) : null;
  return sharedContacts ? answer({ sharedContacts }) : nothingThere();
});

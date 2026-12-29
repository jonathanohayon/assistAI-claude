import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { signOut } from "@/auth";
import { requireSession } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { accountChangedRefusal } from "@/lib/connectors/route-gate";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";
import { DeletionUndoneError, fullyDeleteUser, type ReleaseSummary } from "@/lib/release-user";

// POST /api/dashboard/delete-account
// Body : { confirmEmail: string }
//
// Self-service deletion : le user supprime son propre compte. On exige
// qu'il retape son email pour confirmer (anti fat-finger sur action
// destructive). Cascade DB, puis libère ses numéros. signOut.
// 500 deletion_undone : la base a annulé, rien n'a été supprimé.
//
// Sécurité :
//   - Session auth obligatoire
//   - x-tamara-account (when sent) must be the session's account: 409 account_changed
//   - confirmEmail doit matcher l'email session (sinon refus)
//   - Admin ne peut pas se self-delete via ce endpoint (would lock out
//     l'instance — passer par l'autre admin si plusieurs)
export async function POST(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  // A page opened with another account: refused before anything is read (lib/connectors/expected-account.ts).
  const changed = accountChangedRefusal(req, guard.userId);
  if (changed) return changed;

  const parsed = await parseJsonBody<{ confirmEmail?: string }>(req);
  if (!parsed.ok) return parsed.response;
  const typed = (parsed.data.confirmEmail ?? "").trim().toLowerCase();

  const [me] = await db
    .select({ id: users.id, email: users.email, role: users.role })
    .from(users)
    .where(eq(users.id, guard.userId))
    .limit(1);
  if (!me) {
    return NextResponse.json({ error: "user not found" }, { status: 404 });
  }

  if (me.role === "admin") {
    return NextResponse.json(
      {
        error:
          "Les comptes admin ne peuvent pas s'auto-supprimer. Demande à un autre admin de te supprimer via le panneau /admin.",
      },
      { status: 403 },
    );
  }

  if (typed !== me.email.toLowerCase()) {
    return NextResponse.json(
      {
        error: "L'email saisi ne correspond pas. Annulé.",
      },
      { status: 400 },
    );
  }

  let release: ReleaseSummary;
  try {
    ({ release } = await fullyDeleteUser(me.id));
  } catch (e) {
    if (!(e instanceof DeletionUndoneError)) throw e;
    return safeErrorResponse({ code: "deletion_undone", route: "dashboard/delete-account", error: e, userId: me.id });
  }
  await logEvent({
    source: "auth",
    event: "self_account_deleted",
    message: "self_account_deleted",
    // Audit row (lib/events/audit-events.ts): the deletion record, no e-mail, no error text.
    metadata: {
      // No personal field at all: the account is gone, this row is reached by
      // no scrub (ACCOUNTLESS_EVENTS). Ids and counts only: the address hash
      // is read by nothing, and each failed release has its own event
      // (connector_number_release_failed, naming the claim).
      deletedUserId: me.id,
      twilioReleased: release.releasedCount,
      twilioFailed: release.failedCount,
    },
  });

  // Force-clear la session (le user n'existe plus en DB de toute façon).
  await signOut({ redirect: false });
  return NextResponse.json({ ok: true, twilio: release });
}

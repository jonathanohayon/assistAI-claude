/**
 * Guards d'authentification centralisés pour les routes API (app/api/**).
 *
 * Trois niveaux d'accès existent dans l'app :
 *   1. Session utilisateur (cookie next-auth)        → requireSession()
 *   2. Session utilisateur avec rôle admin           → requireAdmin()
 *   3. Machine-to-machine (worker Railway, crons)    → requireInternalSecret()
 *
 * Chaque guard retourne un objet discriminé `{ ok: true, ... }` ou
 * `{ ok: false, response }` où `response` est la NextResponse d'erreur
 * prête à être retournée. Usage type dans une route :
 *
 *   const guard = await requireAdmin();
 *   if (!guard.ok) return guard.response;
 *   // guard.admin est typé et garanti non-null ici
 *
 * Convention de status codes (HTTP sémantique) :
 *   - 401 unauthorized : credentials absents ou invalides (pas de session,
 *     secret interne manquant/faux).
 *   - 403 forbidden    : authentifié mais droits insuffisants (non-admin
 *     sur une route admin, asUserId sans rôle admin).
 */
import { timingSafeEqual } from "node:crypto";

import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { auth } from "@/auth";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { resolveScopeUserId } from "@/lib/admin-impersonate";
import { loadEmailVerified } from "@/lib/api/verified-lookup";
import { unverifiedRefusal, isWriteMethod } from "@/lib/api/verified-gate";
import { isTryAccount } from "@/lib/voice-try/ids";

// What requireAdmin hands the route: identity only, never a secret column.
type UserRow = Pick<typeof users.$inferSelect, "id" | "email" | "role">;

/**
 * Session utilisateur requise. Retourne l'userId de la session.
 * A write method (anything but GET / HEAD / OPTIONS) also requires a verified
 * e-mail: 403 { error: "email_unverified" } otherwise (lib/api/verified-gate.ts).
 */
export async function requireSession(req: Request): Promise<
  { ok: true; userId: string } | { ok: false; response: NextResponse }
> {
  const session = await auth();
  // The vox try account (#669, lib/voice-try/account.ts) never holds a
  // session (sign-in and the session read exclude it); a token claiming it
  // anyway is no session: nothing is bought, claimed or changed for it.
  if (!session?.user?.id || isTryAccount(session.user.id)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "unauthorized" }, { status: 401 }),
    };
  }
  if (isWriteMethod(req.method) && !(await loadEmailVerified(session.user.id))) {
    return { ok: false, response: unverifiedRefusal() };
  }
  return { ok: true, userId: session.user.id };
}

/**
 * Session utilisateur AVEC rôle admin requise. Retourne id, email et rôle de
 * l'admin (utile pour logEvent, email, etc.).
 */
export async function requireAdmin(): Promise<
  { ok: true; admin: UserRow } | { ok: false; response: NextResponse }
> {
  const session = await auth();
  if (!session?.user?.id) {
    return {
      ok: false,
      response: NextResponse.json({ error: "unauthorized" }, { status: 401 }),
    };
  }
  // Named fields only: the caller never holds the password hash or a token.
  const [me] = await db
    .select({ id: users.id, email: users.email, role: users.role })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);
  if (me?.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json({ error: "forbidden" }, { status: 403 }),
    };
  }
  return { ok: true, admin: me };
}

/**
 * Auth machine-to-machine via header `x-internal-secret` (worker Railway,
 * crons, scripts d'admin interne). Refuse aussi si INTERNAL_SECRET n'est
 * pas configuré côté serveur (fail-closed).
 */
/** Constant-time string comparison (no early exit on the first differing byte). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function requireInternalSecret(
  req: NextRequest,
): { ok: true } | { ok: false; response: NextResponse } {
  const expected = process.env.INTERNAL_SECRET;
  const provided = req.headers.get("x-internal-secret");
  if (!expected || !provided || !safeEqual(provided, expected)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "unauthorized" }, { status: 401 }),
    };
  }
  return { ok: true };
}

/**
 * Résout l'userId effectif pour une route dashboard, avec support de
 * l'impersonation admin : `?asUserId=<uuid>` permet à un admin de lire les
 * données d'un tenant (vue partagée /admin/users/[id] ↔ /dashboard).
 *
 * Retours possibles :
 *   - { userId }              → scope résolu, requête autorisée
 *   - { unauthorized: true }  → pas de session (la route doit répondre 401)
 *   - { unverified: true }    → write method, session e-mail not verified
 *                               (→ unverifiedRefusal(), 403)
 *   - { forbidden: true }     → asUserId demandé par un non-admin (→ 403)
 *
 * The verified check is on the SESSION user: an admin acting for a tenant
 * (?asUserId) is checked on the admin's own account. It runs before the
 * scope is resolved (nothing else is read for an unverified write).
 */
export async function resolveTargetUserId(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return { unauthorized: true as const };
  if (isWriteMethod(req.method) && !(await loadEmailVerified(session.user.id))) {
    return { unverified: true as const };
  }
  const asUserId = req.nextUrl.searchParams.get("asUserId");
  const scope = await resolveScopeUserId({
    sessionUserId: session.user.id,
    asUserId,
  });
  if ("forbidden" in scope) return { forbidden: true as const };
  return { userId: scope.userId };
}

/** True when the signed-in user is an admin (for admin-only fields on shared routes). */
export async function sessionIsAdmin(): Promise<boolean> {
  const session = await auth();
  if (!session?.user?.id) return false;
  const [u] = await db.select({ role: users.role }).from(users).where(eq(users.id, session.user.id)).limit(1);
  return u?.role === "admin";
}

/**
 * The verified gate for a route with its OWN session read (not
 * requireSession / resolveTargetUserId): the 403 { error: "email_unverified" }
 * to send when the signed-in user's e-mail is not verified, else null.
 * No session → null (the route answers its own 401 / anonymous path as
 * before). Checked on the SESSION user (an admin's own account under
 * ?asUserId). Call it first, before anything is read or written.
 */
export async function verifiedWriteGate(): Promise<NextResponse | null> {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;
  return (await loadEmailVerified(id)) ? null : unverifiedRefusal();
}

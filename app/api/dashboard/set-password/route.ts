import bcrypt from "bcryptjs";
import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { unstable_update } from "@/auth";
import { requireSession } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { checkCurrentPassword } from "@/lib/auth/current-password-guard";
import { currentPasswordGuardDeps } from "@/lib/auth/current-password-guard-deps";
import { passwordFingerprint, rotationProof } from "@/lib/auth/password-fingerprint";
import { checkNewPassword } from "@/lib/auth/password-rules";
import { ROTATION_FIELD } from "@/lib/auth/session-jwt";
import { accountChangedRefusal } from "@/lib/connectors/route-gate";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { logEvent } from "@/lib/logger";

// POST /api/dashboard/set-password  body { password, currentPassword? }
// Sets or changes the signed-in account's own password (the session's user,
// never a body field). An account that HAS a password (non-empty hash) must
// prove it with `currentPassword`: a session alone is not enough, since a
// session can outlive the moment its holder lost the right to it. An account
// with no password (the "" sentinel: Google sign-up, or a Google link that
// cleared a pre-verification password) is not asked for one.
//
// Writing password_hash ends every OTHER session of the account
// (lib/auth/session-jwt.ts); the caller's own session is moved to the new
// fingerprint through Auth.js's server-side update().
//
// Errors: 401 unauthorized · 400 too_short · 403 current_password_required /
// current_password_invalid · 429 too_many_attempts · 503 unavailable (the
// guess limiter could not answer: no compare, nothing written) · 409 conflict
// (the password changed during the request) · 409 account_changed (the page was
// opened with another account, x-tamara-account; no header = no check).
//
// Guesses at the current password: 10 per 15 min per account, counted in the
// database (lib/auth/current-password-guard.ts), so the limit holds across
// replicas and deploys. Over the limit → 429 without a bcrypt compare.
export async function POST(req: NextRequest) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  // A page opened with another account: refused before anything is read (lib/connectors/expected-account.ts).
  const changed = accountChangedRefusal(req, guard.userId);
  if (changed) return changed;

  const parsed = await parseJsonBody<{ password?: string; currentPassword?: string }>(req);
  if (!parsed.ok) return parsed.response;
  const rule = checkNewPassword(parsed.data.password);
  if (!rule.ok) return NextResponse.json({ error: rule.error }, { status: 400 });
  const password = rule.password;

  const [row] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, guard.userId))
    .limit(1);
  if (!row) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const oldHash = row.passwordHash;

  if (oldHash !== "") {
    const current = typeof parsed.data.currentPassword === "string" ? parsed.data.currentPassword : "";
    if (!current) {
      return NextResponse.json({ error: "current_password_required" }, { status: 403 });
    }
    const verdict = await checkCurrentPassword(guard.userId, current, oldHash, currentPasswordGuardDeps);
    if (!verdict.ok && verdict.reason === "unavailable") {
      return NextResponse.json({ error: "unavailable" }, { status: 503 });
    }
    if (!verdict.ok && verdict.reason === "limited") {
      return NextResponse.json(
        { error: "too_many_attempts" },
        { status: 429, headers: { "Retry-After": String(verdict.retryAfterSec) } },
      );
    }
    if (!verdict.ok) {
      await logEvent({
        source: "auth",
        event: "password_set_refused",
        message: "Password change refused: wrong current password",
        level: "warn",
        userId: guard.userId,
      });
      return NextResponse.json({ error: "current_password_invalid" }, { status: 403 });
    }
  }

  const passwordHash = await bcrypt.hash(password, 12);
  // Conditional on the hash we checked: a concurrent change (another set,
  // a Google link clearing it) makes this one a no-op instead of a blind
  // overwrite.
  const updated = await db
    .update(users)
    .set({ passwordHash })
    .where(and(eq(users.id, guard.userId), eq(users.passwordHash, oldHash)))
    .returning({ id: users.id });
  if (updated.length === 0) {
    return NextResponse.json({ error: "conflict" }, { status: 409 });
  }

  // Keep the caller signed in: move its token to the new fingerprint. A
  // failure here leaves the password changed and the caller signed out on
  // its next request (it signs in again with the new password).
  let sessionKept = false;
  try {
    const proof = rotationProof(guard.userId, passwordFingerprint(oldHash), passwordFingerprint(passwordHash));
    sessionKept = (await unstable_update({ [ROTATION_FIELD]: proof } as never)) != null;
  } catch {
    sessionKept = false;
  }

  await logEvent({
    source: "auth",
    event: "password_set",
    message: "Password set / changed from settings; older sessions ended",
    userId: guard.userId,
  });

  return NextResponse.json({ ok: true, sessionKept });
}

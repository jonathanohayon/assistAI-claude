// The Credentials provider's authorize (auth.ts), with its I/O injected so the
// unit suite drives every branch. An account with no usable password (the ""
// sentinel set by provisionTenant for Google accounts and by a Google link
// that cleared a pre-verification password, or a NULL read defensively) is
// ALWAYS refused: no hash is ever compared against a missing one.

import type { LogEvent } from "@/lib/logger";
import { emailFields } from "@/lib/event-pii";
import type { Site } from "@/lib/sites";

export interface CredentialsAuthorizeDeps {
  /** The site of this sign-in (lib/auth/account-lookup.ts currentSite). */
  site(): Promise<Site>;
  /** The account of `email` on `site` only. */
  findUser(email: string, site: Site): Promise<{ id: string; email: string; passwordHash: string | null } | null | undefined>;
  compare(password: string, hash: string): Promise<boolean>;
  log(e: LogEvent): Promise<unknown>;
}

export async function credentialsAuthorize(
  creds: Partial<Record<string, unknown>> | undefined,
  deps: CredentialsAuthorizeDeps,
): Promise<{ id: string; email: string } | null> {
  const email = String(creds?.email ?? "").trim().toLowerCase();
  const password = String(creds?.password ?? "");
  if (!email || !password) return null;

  const user = await deps.findUser(email, await deps.site());
  if (!user) {
    await deps.log({
      source: "auth",
      event: "login_failed",
      message: "Login refusé — email inconnu",
      level: "warn",
      metadata: emailFields(email),
    });
    return null;
  }

  // No usable password (Google account, or a Google link that cleared the
  // password set before verification). The dedicated event lets the login
  // page say "sign in with Google" rather than "wrong credentials".
  if (typeof user.passwordHash !== "string" || user.passwordHash === "") {
    await deps.log({
      source: "auth",
      event: "login_no_password",
      message: "Login email refusé — compte sans mot de passe (Google)",
      level: "warn",
      userId: user.id,
      metadata: emailFields(email),
    });
    return null;
  }

  let ok = false;
  try {
    ok = await deps.compare(password, user.passwordHash);
  } catch {
    // A malformed stored hash refuses the sign-in, it never throws.
    ok = false;
  }
  if (!ok) {
    await deps.log({
      source: "auth",
      event: "login_failed",
      message: `Login refusé — mot de passe incorrect`,
      level: "warn",
      userId: user.id,
      metadata: emailFields(email),
    });
    return null;
  }

  await deps.log({
    source: "auth",
    event: "login_success",
    message: "Login réussi",
    userId: user.id,
  });
  return { id: user.id, email: user.email };
}

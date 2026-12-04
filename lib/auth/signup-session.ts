// The session started by a correct sign-up code (POST /api/auth/verify-code),
// with no password and no existing session. SERVER-ONLY.
//
// Mechanism: a ONE-TIME SIGN-IN TOKEN consumed by a credentials-like Auth.js
// provider (auth.ts, id SIGNUP_SESSION_PROVIDER). The verify handler, AFTER
// it marked the account verified:
//   1. issueSignupSessionToken: 32 random bytes (base64url); only its sha256
//      is stored, in one app_settings row `signup_session:<sha256 hex>` →
//      { u: userId, s: site }, written now (database clock);
//   2. calls Auth.js's own server-side signIn(SIGNUP_SESSION_PROVIDER,
//      { token, redirect: false }) in the same request: Auth.js runs the
//      provider's authorize, then callbacks.jwt (lib/auth/session-jwt.ts:
//      the pwfp binding, the site), and sets the session cookie on the
//      response exactly as a password sign-in does (same name, flags,
//      host-only, same 1 h idle maxAge);
//   3. the provider's authorize = consumeSignupSessionToken: ONE statement
//      deletes the row and returns it (single use, even under concurrency),
//      only while it is younger than SIGNUP_SESSION_TOKEN_TTL_SEC; then the
//      account must be on THIS request's site AND verified.
// The token never leaves the server (it is not in any response); a POST to
// the provider's public callback with a guessed token finds no row.
// Stale rows (never consumed) are swept at most once a minute per process.

import { createHash, randomBytes } from "node:crypto";

import { and, eq, sql } from "drizzle-orm";

import { userIdOnSite } from "@/lib/auth/account-lookup";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { isSite, type Site } from "@/lib/sites";

/** The Auth.js provider id (auth.ts). */
export const SIGNUP_SESSION_PROVIDER = "signup-code";
/** A token is usable this long after it is issued (database clock). */
export const SIGNUP_SESSION_TOKEN_TTL_SEC = 60;
export const SIGNUP_SESSION_PREFIX = "signup_session:";

type Rows = unknown[] | { rows: unknown[] };
const rowsOf = (r: Rows): unknown[] => (Array.isArray(r) ? r : r.rows);

const rowKey = (token: string) => `${SIGNUP_SESSION_PREFIX}${createHash("sha256").update(token, "utf8").digest("hex")}`;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** A fresh one-time token for `userId` on `site`. Only its hash is stored. */
export async function issueSignupSessionToken(userId: string, site: Site): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.execute(sql`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${rowKey(token)}, ${JSON.stringify({ u: userId, s: site })}, now())
  `);
  sweepStale();
  return token;
}

/**
 * The provider's authorize: consumes `token` (single use) and returns the
 * account to sign in, or null. Null for: a malformed, unknown, used or stale
 * token, a token of another site, an account gone or NOT verified.
 */
export async function consumeSignupSessionToken(token: unknown, site: Site): Promise<{ id: string; email: string } | null> {
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) return null;
  const [row] = rowsOf(
    (await db.execute(sql`
      DELETE FROM app_settings
       WHERE key = ${rowKey(token)}
         AND updated_at > now() - make_interval(secs => ${SIGNUP_SESSION_TOKEN_TTL_SEC})
      RETURNING value
    `)) as Rows,
  ) as { value: string }[];
  if (!row) return null;
  let v: { u?: unknown; s?: unknown };
  try {
    v = JSON.parse(row.value) as { u?: unknown; s?: unknown };
  } catch {
    return null;
  }
  if (typeof v.u !== "string" || !isSite(v.s) || v.s !== site) return null;
  const [u] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(userIdOnSite(site, v.u), eq(users.emailVerified, true)))
    .limit(1);
  return u ?? null;
}

const SWEEP_EVERY_MS = 60_000;
let lastSweep = -Infinity;

/** Best effort, at most once a minute per process. */
function sweepStale(): void {
  const now = Date.now();
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  void db
    .execute(sql`
      DELETE FROM app_settings
       WHERE starts_with(key, ${SIGNUP_SESSION_PREFIX})
         AND updated_at < now() - make_interval(secs => ${SIGNUP_SESSION_TOKEN_TTL_SEC * 5})
    `)
    .catch(() => {});
}

/**
 * The verify handler's startSession: a token, then Auth.js's signIn with it
 * (`signIn` injected: auth.ts's guarded signIn in production). True when
 * Auth.js accepted it (the cookie is then set on this request's response).
 */
export async function startSignupSession(
  userId: string,
  site: Site,
  signIn: (provider: string, options: { token: string; redirect: false }) => Promise<unknown>,
): Promise<boolean> {
  const token = await issueSignupSessionToken(userId, site);
  try {
    const r = await signIn(SIGNUP_SESSION_PROVIDER, { token, redirect: false });
    if (typeof r === "string") return !/[?&]error=/.test(r);
    // auth.ts's guard answers AUTH_UNAVAILABLE ({ ok: false, … }) without signing in.
    return !(r && typeof r === "object" && (r as { ok?: unknown }).ok === false);
  } catch {
    return false;
  }
}

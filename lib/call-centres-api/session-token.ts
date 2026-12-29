// The session token of the internal call-centres API. Made and read here only.
//
// Format: base64url(JSON { v, u: account id, s: session id, f: password
//         fingerprint, i: signed in at, e: expires at })
//         + "." + base64url(HMAC-SHA256(key, <the first part>)).
//   Times are milliseconds since the epoch.
// SIGNED, not encrypted: it holds ids and lib/auth/password-fingerprint.ts's
// HMAC, never a password hash.
//
// Life: SESSION_IDLE_MS without renewal, SESSION_MAX_MS after the sign-in at
// most. Renewing keeps the session id and the sign-in time.
//
// Key: HKDF-SHA256(AUTH_SECRET) with its own label, so no other value signed
// from AUTH_SECRET reads as a session, nor the reverse. AUTH_SECRET unset →
// both making and reading throw: no session is made or accepted.
//
// Reading, in order: the size, the signature (constant time), and only then
// the content. A readable token is not yet a session: ./account.ts.

import { createHmac, hkdfSync, randomBytes } from "node:crypto";

import { safeEqual } from "@/lib/api/auth-guards";

const KEY_LABEL = "tamara-cc-session-v1";
const VERSION = 1;
export const SESSION_IDLE_MS = 60 * 60_000;
export const SESSION_MAX_MS = 12 * 60 * 60_000;
/** A longer token is refused before anything is computed. */
const MAX_TOKEN_LENGTH = 1024;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;

/** The clock, swappable by the tests; production never reassigns it. */
export const sessionClock = { now: (): number => Date.now() };

export type SessionClaims = {
  userId: string;
  sessionId: string;
  fingerprint: string;
  signedInAt: number;
  expiresAt: number;
};
/** What a route answers. */
export type IssuedSession = { session: string; expiresAt: string };
/** "expired": the signature is right, the time is over. */
export type SessionReading = { state: "live" | "expired"; claims: SessionClaims } | { state: "invalid" };

let cached: { secret: string; key: Buffer } | null = null;
function sessionKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set: no session can be made or read");
  if (cached?.secret !== secret) {
    cached = { secret, key: Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), KEY_LABEL, 32)) };
  }
  return cached.key;
}

const signature = (body: string) => createHmac("sha256", sessionKey()).update(body, "utf8").digest("base64url");

function issue(c: Omit<SessionClaims, "expiresAt">): IssuedSession {
  const expiresAt = Math.min(sessionClock.now() + SESSION_IDLE_MS, c.signedInAt + SESSION_MAX_MS);
  const content = { v: VERSION, u: c.userId, s: c.sessionId, f: c.fingerprint, i: c.signedInAt, e: expiresAt };
  const body = Buffer.from(JSON.stringify(content), "utf8").toString("base64url");
  return { session: `${body}.${signature(body)}`, expiresAt: new Date(expiresAt).toISOString() };
}

/** A new session, signed in now. `fingerprint`: of the password hash that was compared. */
export function newSession(userId: string, fingerprint: string): IssuedSession {
  return issue({ userId, fingerprint, sessionId: randomBytes(32).toString("base64url"), signedInAt: sessionClock.now() });
}

/** The same session with a later expiry. */
export function renewedSession(claims: SessionClaims): IssuedSession {
  return issue(claims);
}

export function readSession(token: string | null): SessionReading {
  const invalid = { state: "invalid" } as const;
  if (!token || token.length > MAX_TOKEN_LENGTH) return invalid;
  const parts = token.split(".");
  if (parts.length !== 2) return invalid;
  const [body, sig] = parts;
  if (!safeEqual(sig, signature(body))) return invalid;

  let c: Record<string, unknown> | null;
  try {
    c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown> | null;
  } catch {
    return invalid;
  }
  if (!c || c.v !== VERSION) return invalid;
  const { u, s, f, i, e } = c;
  if (typeof u !== "string" || !UUID.test(u) || typeof s !== "string" || !SESSION_ID.test(s) || typeof f !== "string" || !f) return invalid;
  if (typeof i !== "number" || typeof e !== "number" || !Number.isSafeInteger(i) || !Number.isSafeInteger(e) || e > i + SESSION_MAX_MS) return invalid;
  return {
    state: sessionClock.now() < e ? "live" : "expired",
    claims: { userId: u, sessionId: s, fingerprint: f, signedInAt: i, expiresAt: e },
  };
}

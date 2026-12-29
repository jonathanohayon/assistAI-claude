// A password clear / set / change ends every older session (unit part; the
// DB part is scripts/tests/session-password-db.test.ts):
//   1. the fingerprint: HKDF-derived key (never the raw AUTH_SECRET), never
//      reveals the hash, "" has one too, constant-time compare;
//   2. the real jwt callback (sessionJwt) with injected reads: no claim →
//      refused; an older hash's claim → refused; the current one → accepted;
//      a Google-only account (hash "") stays signed in until a password is
//      SET, then that session dies on its next request; a deleted account
//      ends its session; only a server-computed rotation proof moves a
//      token to the new password;
//   3. source guards: auth.ts delegates to sessionJwt; the full list of files
//      that write password_hash; set-password reads the session's own user.
// Mock data only. Run with:  npx tsx scripts/tests/session-password-fingerprint.test.ts

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import type { JWT } from "next-auth/jwt";

import * as fp from "../../lib/auth/password-fingerprint";
import { ROTATION_FIELD, sessionJwt, type SessionJwtDeps as Deps } from "../../lib/auth/session-jwt";

// The key is derived lazily, on the first fingerprint.
process.env.AUTH_SECRET = "unit-test-secret-not-a-real-one";

const UID = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const H1 = "$2a$04$mockmockmockmockmockmuQ1y0oZJ8cE4kqV0Xx1xYwz9nB2c3d4e"; // shaped like bcrypt, not a real password's
const H2 = "$2a$04$othermockothermockotheOq3pZ1bW6kR2sT9vX8yA7cD5eF4gH2";

// A mutable "users table" the callback reads.
function store(initial: Record<string, { email: string; passwordHash: string }>) {
  const rows = { ...initial };
  const reads: string[] = [];
  const deps: Deps = {
    site: async () => "reception",
    findByEmail: async (email) => {
      reads.push(`email:${email}`);
      const e = Object.entries(rows).find(([, r]) => r.email === email);
      return e ? { id: e[0], passwordHash: e[1].passwordHash } : undefined;
    },
    findPasswordHash: async (id) => {
      reads.push(`id:${id}`);
      return rows[id]?.passwordHash;
    },
  };
  return { rows, deps, reads };
}

const signInCredentials = (deps: Deps) => sessionJwt({ token: { email: "owner@example.com" } as JWT, user: { id: UID }, account: { provider: "credentials" }, trigger: "signIn" }, deps);
const signInGoogle = (deps: Deps, email = "owner@example.com") => sessionJwt({ token: { email } as JWT, user: { id: "google-sub-123" }, account: { provider: "google" }, trigger: "signIn" }, deps);
// A later request: Auth.js decodes the cookie and calls jwt({ token }).
const nextRequest = (deps: Deps, token: JWT) => sessionJwt({ token: { ...token } }, deps);

async function main() {
  // ── 1. The fingerprint ────────────────────────────────────────────────
  {
    const a = fp.passwordFingerprint(H1);
    assert.match(a, /^[A-Za-z0-9_-]{22}$/, "16 bytes, base64url");
    assert.equal(Buffer.from(a, "base64url").length, fp.FINGERPRINT_BYTES);
    assert.notEqual(a, H1, "differs from the hash");
    assert.ok(!H1.includes(a) && !a.includes(H1.slice(7, 20)), "no part of the hash in the fingerprint");
    assert.equal(fp.passwordFingerprint(H1), a, "deterministic");
    assert.notEqual(fp.passwordFingerprint(H2), a, "another hash, another fingerprint");
    const empty = fp.passwordFingerprint("");
    assert.match(empty, /^[A-Za-z0-9_-]{22}$/, '"" (no password) has a fingerprint too');
    assert.notEqual(empty, a);
    // The key is NOT the raw AUTH_SECRET (HKDF with its own info label).
    const raw = createHmac("sha256", process.env.AUTH_SECRET!).update("pwfp-v1:" + H1).digest().subarray(0, 16).toString("base64url");
    assert.notEqual(a, raw, "the HMAC key is derived, never the raw AUTH_SECRET");
    // The key follows the secret (the cache is per secret value).
    const saved = process.env.AUTH_SECRET;
    process.env.AUTH_SECRET = "another-unit-test-secret";
    assert.notEqual(fp.passwordFingerprint(H1), a, "another secret, another fingerprint");
    delete process.env.AUTH_SECRET;
    assert.throws(() => fp.passwordFingerprint(H1), /AUTH_SECRET/, "no secret: fails closed");
    process.env.AUTH_SECRET = saved;
    assert.equal(fp.passwordFingerprint(H1), a);
    // Compare: constant time, false on anything but an equal string.
    assert.equal(fp.fingerprintsEqual(a, a), true);
    assert.equal(fp.fingerprintsEqual(a, fp.passwordFingerprint(H2)), false);
    assert.equal(fp.fingerprintsEqual(a, a.slice(0, 21)), false, "length mismatch");
    for (const bad of [undefined, null, 0, {}, [a]]) assert.equal(fp.fingerprintsEqual(bad, a), false);
    const src = readFileSync("lib/auth/password-fingerprint.ts", "utf8");
    assert.match(src, /timingSafeEqual\(x, y\)/, "constant-time compare");
    assert.match(src, /hkdfSync\("sha256", secret, Buffer\.alloc\(0\), HKDF_INFO, 32\)/, "HKDF from AUTH_SECRET");
    assert.match(src, /const HKDF_INFO = "tamara-pwfp-v1";/, "its own info label");
    assert.doesNotMatch(src, /createHmac\("sha256", (process\.env\.AUTH_SECRET|secret)\)/, "never the raw secret as HMAC key");
    console.log("ok: fingerprint (HKDF key, 16 bytes, never the hash, constant-time compare)");
  }

  // ── 2. The jwt callback ───────────────────────────────────────────────
  {
    const s = store({ [UID]: { email: "owner@example.com", passwordHash: H1 } });
    const t = (await signInCredentials(s.deps))!;
    assert.equal(t.sub, UID);
    assert.equal(t.pwfp, fp.passwordFingerprint(H1), "sign-in binds the token to the current hash");
    assert.ok(!JSON.stringify(t).includes(H1), "the token never carries the hash");
    assert.ok(await nextRequest(s.deps, t), "the current fingerprint: accepted");
    assert.deepEqual(s.reads.slice(-1), [`id:${UID}`], "every request re-reads the row (one explicit pick)");

    // No fingerprint (every session issued before this deploy): refused.
    assert.equal(await nextRequest(s.deps, { sub: UID, email: "owner@example.com" }), null, "no pwfp: refused");
    assert.equal(await nextRequest(s.deps, { ...t, pwfp: "" }), null, "empty pwfp: refused");
    assert.equal(await nextRequest(s.deps, { ...t, pwfp: 42 as unknown as string }), null, "non-string pwfp: refused");
    // The fingerprint of an older hash: refused.
    s.rows[UID].passwordHash = H2; // a password change by ANY writer
    assert.equal(await nextRequest(s.deps, t), null, "an older hash's fingerprint: refused");
    assert.equal(await nextRequest(s.deps, t), null, "and stays refused");
    s.rows[UID].passwordHash = ""; // a clear (the #457 Google link)
    assert.equal(await nextRequest(s.deps, t), null, "a cleared password: refused");
    // No sub / a deleted account.
    assert.equal(await nextRequest(s.deps, { pwfp: t.pwfp }), null, "no sub: refused");
    const t2 = (await signInCredentials(s.deps))!;
    delete s.rows[UID];
    assert.equal(await nextRequest(s.deps, t2), null, "deleted account: refused");
    // A sign-in on a missing account issues nothing.
    assert.equal(await signInCredentials(s.deps), null);
    assert.equal(await signInGoogle(s.deps), null);
    console.log("ok: no pwfp / older hash / cleared / deleted → refused; current → accepted");
  }

  // Google-only account: stays signed in until a password is SET.
  {
    const s = store({ [UID]: { email: "owner@example.com", passwordHash: "" } });
    const g = (await signInGoogle(s.deps, "Owner@Example.com"))!;
    assert.equal(g.sub, UID, "Google: sub resolved by lower-cased email");
    assert.equal(g.pwfp, fp.passwordFingerprint(""));
    for (let i = 0; i < 3; i++) assert.ok(await nextRequest(s.deps, g), `Google-only session valid (request ${i + 1})`);
    s.rows[UID].passwordHash = H1; // set-password (by anyone holding a session)
    assert.equal(await nextRequest(s.deps, g), null, "after a password is SET, the Google session dies on its next request");
    console.log("ok: Google-only session valid until a password is set, then refused");
  }

  // The caller's own session: only a server-computed rotation proof moves it.
  {
    const s = store({ [UID]: { email: "owner@example.com", passwordHash: H1 }, [OTHER]: { email: "other@example.com", passwordHash: H1 } });
    const caller = (await signInCredentials(s.deps))!;
    const stale = { ...caller }; // another session of the same account (same old fingerprint)
    const oldFp = fp.passwordFingerprint(H1);
    s.rows[UID].passwordHash = H2;
    const newFp = fp.passwordFingerprint(H2);
    const update = (token: JWT, session: unknown) => sessionJwt({ token: { ...token }, trigger: "update", session }, s.deps);

    // Forged / foreign payloads through the client-reachable update endpoint.
    assert.equal(await update(stale, {}), null, "update without a proof: refused");
    assert.equal(await update(stale, { [ROTATION_FIELD]: newFp }), null, "the new fingerprint itself is not a proof");
    assert.equal(await update(stale, { pwfp: newFp, user: { pwfp: newFp } }), null, "a pwfp in the payload is ignored");
    assert.equal(await update(stale, { [ROTATION_FIELD]: fp.rotationProof(OTHER, oldFp, newFp) }), null, "another user's proof: refused");
    assert.equal(await update(stale, { [ROTATION_FIELD]: fp.rotationProof(UID, oldFp, fp.passwordFingerprint("x")) }), null, "a proof for another new hash: refused");
    assert.equal(await update(stale, { [ROTATION_FIELD]: null }), null);

    // The route's proof (computed server side, never sent to a client).
    const rotated = (await update(caller, { [ROTATION_FIELD]: fp.rotationProof(UID, oldFp, newFp) }))!;
    assert.ok(rotated, "the caller's session is re-issued");
    assert.equal(rotated.pwfp, newFp);
    assert.ok(await nextRequest(s.deps, rotated), "the caller stays signed in on its next request");
    assert.equal(await nextRequest(s.deps, stale), null, "the other session of the same account is refused");
    // The proof does not resurrect a token from an even older password.
    const ancient = { ...caller, pwfp: fp.passwordFingerprint("$2a$04$ancient") };
    assert.equal(await update(ancient, { [ROTATION_FIELD]: fp.rotationProof(UID, oldFp, newFp) }), null, "proof bound to the old fingerprint");
    // An update on a VALID token without a proof leaves it valid and unchanged.
    const same = (await update(rotated, { name: "x" }))!;
    assert.equal(same.pwfp, newFp);
    console.log("ok: only the server's rotation proof keeps the caller signed in; forged updates refused");
  }

  // ── 3. Source guards ──────────────────────────────────────────────────
  {
    const auth = readFileSync("auth.ts", "utf8");
    assert.match(auth, /jwt: \(params\) => sessionJwt\(params, sessionJwtDeps\)/, "auth.ts delegates the jwt callback to sessionJwt");
    assert.match(auth, /unstable_update \} = NextAuth\(/, "auth.ts exports the server-side update");
    const deps = readFileSync("lib/auth/session-jwt-deps.ts", "utf8");
    assert.doesNotMatch(deps, /\.select\(\)/, "explicit picks only on the session path");
    const jwtSrc = readFileSync("lib/auth/session-jwt.ts", "utf8");
    assert.equal((jwtSrc.match(/sessionPasswordValid\(/g) ?? []).length, 1, "ONE check, in one function");

    // EVERY file outside the tests that names the password hash, by role. A
    // new writer fails this list: decide whether it must end older sessions
    // (it does automatically: the check is at read time) and add it here.
    const ROLES: Record<string, "writer" | "reader"> = {
      "app/api/dashboard/set-password/route.ts": "writer", // set / change (current password asked)
      "lib/auth/google-sign-in.ts": "reader", // #457 / #536: the link clears it through signup-setup.ts verifyAccount (unverified only)
      "lib/auth/provision-tenant.ts": "writer", // INSERT of a new account (no older session)
      "lib/db/seed.ts": "writer", // dev seed: admin password reset
      "scripts/migrate.mjs": "writer", // startup: ADMIN_PASSWORD rotation of the admin
      "lib/password-reset/deps.ts": "writer", // SITE7: reset link (single-use token, the account's own site)
      "lib/password-reset/confirm.ts": "reader", // SITE7: hashes the new password for deps.ts
      "app/api/dashboard/me/route.ts": "reader", // SITE7: hasPassword boolean computed in SQL
      "app/vox-site/[locale]/compte/settings-source.ts": "reader", // V8: the same hasPassword boolean computed in SQL (the hash is never selected)
      "lib/verification-limits/signup.ts": "reader", // hashes for provisionTenant (insert)
      "lib/verification-limits/deps.ts": "writer", // #536: wipes a LEGACY password of an UNVERIFIED row at a sign-up reuse
      "lib/auth/signup-setup.ts": "writer", // #536: the password step (setup consumed + password + verified, one transaction)
      "lib/verification-limits/set-password.ts": "reader", // #536: hashes the chosen password for signup-setup.ts
      "lib/auth/credentials-authorize.ts": "reader",
      "lib/auth/credentials-deps.ts": "reader",
      "lib/auth/session-jwt-deps.ts": "reader",
      "lib/auth/session-jwt.ts": "reader",
      "lib/auth/password-fingerprint.ts": "reader",
      "app/api/internal/call-centres/v1/auth/sign-in/route.ts": "reader", // the fingerprint of the hash that was compared
      "lib/call-centres-api/account.ts": "reader", // the session's fingerprint against the current hash, on every call
      "lib/db/schema.ts": "reader",
      "lib/voice-try/account.ts": "writer", // #669: INSERTS the try account with a NON-hash literal (no login possible), ON CONFLICT DO NOTHING; never updates it
      "app/[locale]/dashboard/settings/page.tsx": "reader",
    };
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js)$/.test(name) && /passwordHash|password_hash/.test(readFileSync(p, "utf8"))) found.push(p);
      }
    };
    for (const d of ["app", "lib", "components"]) walk(d);
    for (const f of readdirSync("scripts")) if (/\.(mjs|ts|js)$/.test(f) && /passwordHash|password_hash/.test(readFileSync(join("scripts", f), "utf8"))) found.push(join("scripts", f));
    assert.deepEqual(found.sort(), Object.keys(ROLES).sort(), "the files that touch password_hash are exactly the reviewed list");
    for (const [f, role] of Object.entries(ROLES)) {
      const src = readFileSync(f, "utf8");
      const writes = /\.set\(\{[^}]*passwordHash|passwordHash,\s*\n|update users set password_hash|insert into users \([^)]*password_hash/i.test(src);
      assert.equal(writes, role === "writer", `${f}: ${role}`);
    }

    const route = readFileSync("app/api/dashboard/set-password/route.ts", "utf8");
    assert.match(route, /eq\(users\.id, guard\.userId\)/, "set-password reads the session's own user");
    assert.doesNotMatch(route, /userId\??:\s*string/, "no target user in the body");
    // #530: the compare moved into the DB-limited guard (lib/auth/current-password-guard.ts);
    // its behaviour is proven by scripts/tests/set-password-limit-db.test.ts.
    assert.match(route, /if \(oldHash !== ""\)[\s\S]*current_password_required[\s\S]*checkCurrentPassword\(guard\.userId, current, oldHash/, "current password required whenever one exists");
    assert.match(route, /eq\(users\.passwordHash, oldHash\)/, "conditional write on the checked hash");
    assert.match(route, /unstable_update\(\{ \[ROTATION_FIELD\]: proof \}/, "the caller's session is re-issued");
    console.log("ok: source guards (auth.ts, password_hash writers, set-password)");
  }
  console.log("session-password-fingerprint: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

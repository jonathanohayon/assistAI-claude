// Pre-account-takeover guard (unit part; the DB part is
// scripts/tests/google-link-password-db.test.ts):
//   1. credentials sign-in refuses an account with no usable password (the ""
//      sentinel, a NULL read, a malformed hash) and never throws;
//   2. the right password still signs in, a wrong one is refused;
//   3. a password sign-up on an existing account (password or Google) is
//      refused before any hash / provision: nothing is created or overwritten;
//   4. source guards: auth.ts delegates to credentialsAuthorize; the Google
//      link clears the hash in the SAME update that verifies the account, and
//      only on an unverified account; its event carries no email.
// Mock data only (example.com). Run with:  npx tsx scripts/tests/google-link-password.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import bcrypt from "bcryptjs";

import { credentialsAuthorize, type CredentialsAuthorizeDeps } from "../../lib/auth/credentials-authorize";
import { SIGN_IN_DUMMY_HASH } from "../../lib/auth/sign-in-limit";
import type { LogEvent } from "../../lib/logger";
import { signupWithEmail, type SignupDeps } from "../../lib/verification-limits/signup";

const EMAIL = "victim@example.com";
const P = "attacker-pass-123";

function authDeps(passwordHash: string | null, compare?: CredentialsAuthorizeDeps["compare"], emailVerified = true) {
  const logs: LogEvent[] = [];
  const hashes: string[] = [];
  const deps: CredentialsAuthorizeDeps = {
    site: async () => "reception",
    findUser: async () => ({ id: "u1", email: EMAIL, passwordHash, emailVerified }),
    compare: async (p, h) => {
      hashes.push(h);
      return (compare ?? ((a, b) => bcrypt.compare(a, b)))(p, h);
    },
    log: async (e) => {
      logs.push(e);
    },
    // The guess limiter never refuses here (scripts/tests/sign-in-limit*.test.ts covers it).
    limit: {
      hashKey: () => Buffer.alloc(32, 1),
      reserve: async () => ({ ok: true, at: 1 }),
      refund: async () => {},
      countAccountFailure: async () => ({ day: "2026-01-01", count: 1 }),
      alert: async () => {},
    },
  };
  return { deps, logs, hashes };
}

async function main() {
  const hashP = await bcrypt.hash(P, 4);

  // ── 1. No usable password → refused, never compared against, never throws
  for (const [label, hash] of [["empty sentinel", ""], ["NULL", null]] as const) {
    const t = authDeps(hash);
    assert.equal(await credentialsAuthorize({ email: EMAIL, password: P }, t.deps), null, `${label}: refused`);
    assert.equal(await credentialsAuthorize({ email: EMAIL, password: "" }, t.deps), null, `${label}: empty password refused`);
    // One compare per attempt (the timing class of a wrong password), always
    // against the dummy hash: never against the missing one.
    assert.deepEqual(t.hashes, [SIGN_IN_DUMMY_HASH], `${label}: only the dummy hash is compared, never a missing hash`);
    assert.equal(t.logs[0]?.event, "login_no_password", `${label}: dedicated event`);
  }
  // ── 1b. An UNVERIFIED account never signs in with a password (the right
  // one included): the same null as a wrong password, ONE compare, against the
  // dummy hash (never its own, possibly a stranger's legacy password).
  {
    const wrong = authDeps(hashP);
    assert.equal(await credentialsAuthorize({ email: EMAIL, password: "wrong-pass-000" }, wrong.deps), null);
    for (const pw of [P, "wrong-pass-000"]) {
      const t = authDeps(hashP, undefined, false);
      assert.equal(await credentialsAuthorize({ email: EMAIL, password: pw }, t.deps), null, "unverified: refused");
      assert.deepEqual(t.hashes, [SIGN_IN_DUMMY_HASH], "unverified: one compare, the dummy hash");
      assert.equal(t.logs[0]?.event, "login_unverified");
    }
    // A missing flag reads as unverified (fail closed).
    const t = authDeps(hashP, undefined, undefined as unknown as boolean);
    (t.deps as { findUser: unknown }).findUser = async () => ({ id: "u1", email: EMAIL, passwordHash: hashP });
    assert.equal(await credentialsAuthorize({ email: EMAIL, password: P }, t.deps), null, "no flag: refused");
    console.log("ok: password sign-in on an unverified account → the generic refusal, one compare");
  }
  {
    const t = authDeps("not-a-bcrypt-hash", async () => {
      throw new Error("Invalid hash");
    });
    assert.equal(await credentialsAuthorize({ email: EMAIL, password: P }, t.deps), null, "a throwing compare refuses");
    assert.equal(t.logs[0]?.event, "login_failed");
  }
  {
    const t = authDeps("not-a-bcrypt-hash");
    assert.equal(await credentialsAuthorize({ email: EMAIL, password: P }, t.deps), null, "a malformed hash refuses");
  }

  // ── 2. Normal password behaviour unchanged ──────────────────────────────
  {
    const t = authDeps(hashP);
    assert.deepEqual(await credentialsAuthorize({ email: ` ${EMAIL.toUpperCase()} `, password: P }, t.deps), { id: "u1", email: EMAIL });
    assert.equal(t.logs.at(-1)?.event, "login_success");
    assert.equal(await credentialsAuthorize({ email: EMAIL, password: "wrong-pass-1" }, t.deps), null);
    assert.equal(t.logs.at(-1)?.event, "login_failed");
  }
  {
    const t = authDeps(hashP);
    t.deps.findUser = async () => null;
    assert.equal(await credentialsAuthorize({ email: EMAIL, password: P }, t.deps), null, "unknown email refused");
  }
  // No event of the authorize path carries the email in clear.
  {
    const t = authDeps("");
    await credentialsAuthorize({ email: EMAIL, password: P }, t.deps);
    assert.ok(!JSON.stringify(t.logs).includes("@"), "no email in clear in the events");
  }

  // ── 3. Password sign-up on an existing account: the neutral answer, nothing written ─
  for (const [label, existingHash] of [
    ["password account", hashP],
    ["Google-created / Google-linked account", ""],
  ] as const) {
    let provisioned = 0;
    const deps: SignupDeps = {
      consume: async () => ({ ok: true }) as never,
      site: async () => "reception",
      findUser: async () => ({ id: "u-existing", passwordHash: existingHash, emailVerified: true, locale: "en" }),
      provision: async () => {
        provisioned++;
        return { id: "new" };
      },
      createCode: async () => ({ ok: true, code: "000000" }),
      send: async () => ({ ok: true }) as never,
      wipeUnverifiedPassword: async () => assert.fail("a verified account's password is never wiped"),
      sendOwnerNotice: async () => ({ ok: true }),
      log: async () => {},
      defer: () => false,
    };
    const out = await signupWithEmail({ email: EMAIL, password: "another-pass-9", locale: "en", ip: "192.0.2.1" }, deps);
    assert.deepEqual(out, { ok: true, next: "check_inbox", email: EMAIL }, `${label}: the neutral answer`);
    assert.equal(provisioned, 0, `${label}: no account created / overwritten`);
  }

  // ── 4. Source guards ────────────────────────────────────────────────────
  const auth = readFileSync("auth.ts", "utf8");
  assert.match(auth, /authorize: \(creds, request\) => credentialsAuthorize\(creds, credentialsDeps, request\)/, "auth.ts delegates to credentialsAuthorize");
  assert.doesNotMatch(auth, /bcrypt\.compare\(password, user\.passwordHash\)/, "no second inline compare left in auth.ts");
  const g = readFileSync("lib/auth/google-sign-in.ts", "utf8");
  // #536: the link goes through THE verification (lib/auth/signup-setup.ts
  // verifyAccount: one transaction, the hash cleared, only while unverified,
  // the seed reset); its behaviour is proven in neutral-signup-db / google-link-password-db.
  assert.match(g, /if \(!existing\.emailVerified\) \{[\s\S]*?await verifyAccount\(existing\.id, site, ""\);/, "an unverified row is verified through verifyAccount, password cleared");
  const setupSrc = readFileSync("lib/auth/signup-setup.ts", "utf8");
  assert.match(setupSrc, /WHERE id = \$\{userId\} AND site = \$\{site\} AND email_verified = false\s*FOR UPDATE/, "only while unverified, row locked");
  const ev = g.slice(g.indexOf('event: "google_link_cleared_password"'));
  const call = ev.slice(0, ev.indexOf("});"));
  assert.ok(call.length > 0, "the event exists");
  assert.doesNotMatch(call, /email|metadata/, "the event has no email and no metadata");

  console.log("google-link-password: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

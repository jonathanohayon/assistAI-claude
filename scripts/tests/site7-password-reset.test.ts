// SITE7: the password-reset handlers (lib/password-reset/request.ts,
// confirm.ts) and their pure rules (policy.ts), with every I/O faked: the
// limiter is the REAL decision (lib/rate-limit-db-core.ts decideRateLimit)
// over an in-memory ledger and a test clock; the sender only records; no
// database, no e-mail, no network. The DB half (the real SQL, sessions,
// concurrency, the migration) is scripts/site7-password-reset-db.sh.
// Mock data only (example.com). Never prints a token or a hash.
// Run with: npx tsx scripts/tests/site7-password-reset.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { handleResetConfirm, type ResetConfirmDeps } from "../../lib/password-reset/confirm";
import {
  hashResetToken,
  isTokenShaped,
  newResetToken,
  passwordResetLink,
  RESET_PASSWORD_PATH as R,
  resetPagePath,
} from "../../lib/password-reset/policy";
import { handleResetRequest, type ResetRequestDeps } from "../../lib/password-reset/request";
import { decideRateLimit, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import type { Site } from "../../lib/sites";
import type { LogEvent } from "../../lib/logger";

const SITE_HOSTS = "reception=app.example.com;leads=leads.example.com;vox=vox.example.com";

/** The real limiter decision over in-memory ledgers, on a test clock. */
function fakeLimiter() {
  const ledgers = new Map<string, RateLimitLedger>();
  const clock = { now: 1_800_000_000_000 };
  const consume: ResetRequestDeps["consume"] = async ({ bucket, accountId, windowMs, perAccount, global }) => {
    const { result, next } = decideRateLimit(ledgers.get(bucket) ?? {}, accountId, clock.now, { windowMs, perAccount, global });
    ledgers.set(bucket, next);
    return result;
  };
  return { consume, clock, ledgers };
}

type Sent = { to: string; link: string; locale: string | null; site: Site };

/** Accounts: (site, email) → account. */
function requestDeps(accounts: Record<string, { id: string; locale: string | null }>, site: Site, over: Partial<ResetRequestDeps> = {}) {
  const sent: Sent[] = [];
  const issued: { userId: string; tokenHash: string }[] = [];
  const logs: LogEvent[] = [];
  const lookups: { email: string; site: Site }[] = [];
  const lim = fakeLimiter();
  const deps: ResetRequestDeps = {
    consume: lim.consume,
    site: async () => site,
    findUser: async (email, s) => {
      lookups.push({ email, site: s });
      return accounts[`${s}|${email}`] ?? null;
    },
    issueToken: async (userId, tokenHash) => {
      issued.push({ userId, tokenHash });
    },
    send: async (to, link, locale, s) => {
      sent.push({ to, link, locale, site: s });
      return { ok: true };
    },
    log: async (ev) => {
      logs.push(ev);
    },
    defer: () => false,
    // Every site can send its e-mails here (the sender check has its own suite).
    senderReady: () => true,
    ...over,
  };
  return { deps, sent, issued, logs, lookups, lim };
}

async function main() {
  process.env.SITE_HOSTS = SITE_HOSTS;
  const ACCOUNTS = {
    "vox|known@example.com": { id: "u-vox", locale: "en" },
    "reception|recep@example.com": { id: "u-rec", locale: "fr" },
  };

  // ── policy ────────────────────────────────────────────────────────────
  {
    const a = newResetToken();
    const b = newResetToken();
    assert.equal(a.length, 43, "32 bytes, base64url: 43 characters");
    assert.ok(isTokenShaped(a) && isTokenShaped(b));
    assert.notEqual(a, b, "two tokens differ");
    assert.equal(hashResetToken(a), createHash("sha256").update(a).digest("hex"), "the stored form is sha256 hex");
    assert.match(hashResetToken(a), /^[0-9a-f]{64}$/);
    assert.equal(isTokenShaped(a.slice(1)), false, "too short");
    assert.equal(isTokenShaped(`${a.slice(1)}=`), false, "padding / foreign characters");
    assert.equal(isTokenShaped(42), false);
    assert.equal(resetPagePath("vox", "en"), R.vox("en"));
    assert.equal(resetPagePath("vox", "fr"), R.vox("fr"));
    assert.equal(resetPagePath("vox", "he"), R.vox("fr"), "vox has no Hebrew yet: fr");
    assert.equal(resetPagePath("reception", "he"), R.reception, "reception auth pages are not locale-prefixed");
    const link = passwordResetLink("vox", "en", "T".repeat(43));
    assert.equal(link, `https://vox.example.com${R.vox("en")}#token=${"T".repeat(43)}`, "the vox origin, the token in the fragment");
    assert.ok(!link.includes("?"), "never a query string");
    assert.equal(passwordResetLink("reception", "fr", "x", {}), `https://aitamara.com${R.reception}#token=x`, "SITE_HOSTS unset: today's base");
    console.log("ok: policy: 43-char base64url tokens, sha256 hex at rest, link on the site's origin with #token=");
  }

  // ── request: the same 200 for a known and an unknown address ──────────
  {
    const k = requestDeps(ACCOUNTS, "vox");
    const known = await handleResetRequest({ email: " Known@Example.com " }, "203.0.113.1", k.deps);
    const u = requestDeps(ACCOUNTS, "vox");
    const unknown = await handleResetRequest({ email: "nobody@example.com" }, "203.0.113.1", u.deps);
    assert.deepEqual(known, unknown, "byte-identical answer: no enumeration");
    assert.deepEqual(known, { status: 200, body: { ok: true } });
    assert.equal(k.sent.length, 1, "known: one e-mail");
    assert.equal(u.sent.length, 0, "unknown: no e-mail");
    assert.equal(u.issued.length, 0, "unknown: no token");
    const m = k.sent[0];
    assert.equal(m.to, "known@example.com", "normalised address");
    assert.equal(m.site, "vox", "sent as the account's site (its sender + brand)");
    assert.equal(m.locale, "en");
    assert.ok(m.link.startsWith(`https://vox.example.com${R.vox("en")}#token=`), "the link is on vox's origin");
    const token = m.link.split("#token=")[1];
    assert.ok(isTokenShaped(token));
    assert.deepEqual(k.issued, [{ userId: "u-vox", tokenHash: hashResetToken(token) }], "only the HASH is stored, for that account");
    assert.ok(!JSON.stringify(k.logs).includes(token), "the token is never logged");
    assert.ok(!JSON.stringify(k.logs).includes(hashResetToken(token)), "nor its hash");
    assert.ok(!JSON.stringify(k.logs).includes("known@example.com"), "nor the address");
    assert.deepEqual(k.lookups, [{ email: "known@example.com", site: "vox" }], "one lookup, on the current site");
    console.log("ok: request: known / unknown → the same 200; e-mail + hashed token only for the known account, link on its site");
  }

  // ── request: an account of ANOTHER site gets nothing ──────────────────
  {
    // recep@ exists on reception only; the request comes from vox.
    const r = requestDeps(ACCOUNTS, "vox");
    assert.deepEqual(await handleResetRequest({ email: "recep@example.com" }, "203.0.113.2", r.deps), { status: 200, body: { ok: true } });
    assert.equal(r.sent.length, 0, "a reception account is not reset from vox");
    // known@ exists on vox only; the request comes from reception.
    const r2 = requestDeps(ACCOUNTS, "reception");
    await handleResetRequest({ email: "known@example.com" }, "203.0.113.2", r2.deps);
    assert.equal(r2.sent.length, 0, "a vox account is not reset from reception");
    // The reception account from reception: its link is on reception's origin.
    await handleResetRequest({ email: "recep@example.com" }, "203.0.113.2", r2.deps);
    assert.equal(r2.sent.length, 1);
    assert.ok(r2.sent[0].link.startsWith(`https://app.example.com${R.reception}#token=`), "reception's origin");
    assert.equal(r2.sent[0].site, "reception");
    console.log("ok: request: only an account of the CURRENT site gets a link, on that site's origin");
  }

  // ── request: a send failure / a refused sender is the same 200 ────────
  {
    for (const result of [{ ok: false, error: "site_sender_not_configured" }, { ok: false, error: "boom" }]) {
      const r = requestDeps(ACCOUNTS, "vox", { send: async () => result });
      assert.deepEqual(await handleResetRequest({ email: "known@example.com" }, "203.0.113.3", r.deps), { status: 200, body: { ok: true } });
      assert.equal(r.logs.at(-1)?.event, "password_reset_send_failed");
    }
    const thrower = requestDeps(ACCOUNTS, "vox", {
      send: async () => {
        throw new Error("network");
      },
    });
    assert.equal((await handleResetRequest({ email: "known@example.com" }, "203.0.113.3", thrower.deps)).status, 200);
    const quoting = requestDeps({ "vox|zoé@localhost": { id: "u-vox", locale: "en" } }, "vox", { send: async (to) => ({ ok: false, error: `Invalid to field: ${to}` }) });
    assert.equal((await handleResetRequest({ email: "zoé@localhost" }, "203.0.113.3", quoting.deps)).status, 200);
    assert.equal(quoting.logs.at(-1)?.metadata?.error, "Invalid to field: [email]");
    assert.ok(!JSON.stringify(quoting.logs).includes("zoé"));
    console.log("ok: request: send failure / refused sender → the same 200, logged server-side");
  }

  // ── request: timing, the slow work is off the response path ───────────
  {
    const deferred: (() => Promise<void>)[] = [];
    const slowSend = async () => {
      await new Promise((r) => setTimeout(r, 150));
      return { ok: true };
    };
    const time = async (email: string) => {
      const r = requestDeps(ACCOUNTS, "vox", {
        send: slowSend,
        defer: (task) => {
          deferred.push(task);
          return true;
        },
      });
      const t0 = performance.now();
      const res = await handleResetRequest({ email }, "203.0.113.4", r.deps);
      return { ms: performance.now() - t0, res, r };
    };
    const known: number[] = [];
    const unknown: number[] = [];
    for (let i = 0; i < 20; i++) {
      const a = await time("known@example.com");
      const b = await time("nobody@example.com");
      assert.deepEqual(a.res, b.res);
      known.push(a.ms);
      unknown.push(b.ms);
      assert.equal(a.r.sent.length, 0, "known: nothing sent on the response path");
    }
    const median = (xs: number[]) => xs.slice().sort((x, y) => x - y)[Math.floor(xs.length / 2)];
    assert.ok(median(known) < 50, `known answers before the 150 ms send (median ${median(known).toFixed(1)} ms)`);
    assert.ok(Math.abs(median(known) - median(unknown)) < 25, "known and unknown answer in about the same time");
    assert.equal(deferred.length, 20, "the delivery was deferred for each known request only");
    await Promise.all(deferred.map((t) => t()));
    console.log("ok: request: token + send deferred; known / unknown answer in about the same time");
  }

  // ── request: rate limits per (site, address) and per IP ───────────────
  {
    const r = requestDeps(ACCOUNTS, "vox");
    const ask = (email: string, ip = "203.0.113.5") => handleResetRequest({ email }, ip, r.deps);
    assert.equal((await ask("known@example.com")).status, 200);
    // A double tap within 60 s: the same 200, no second e-mail.
    assert.deepEqual(await ask("known@example.com"), { status: 200, body: { ok: true } });
    assert.equal(r.sent.length, 1, "cooldown: one e-mail");
    // 5 per hour per address, then 429 (whether or not the address has an account).
    for (let i = 0; i < 4; i++) {
      r.lim.clock.now += 61_000;
      assert.equal((await ask("known@example.com", `198.51.100.${i}`)).status, 200);
    }
    assert.equal(r.sent.length, 5);
    r.lim.clock.now += 61_000;
    const sixth = await ask("known@example.com", "198.51.100.9");
    assert.equal(sixth.status, 429, "6th in the hour: limited");
    assert.deepEqual(sixth.body, { ok: false, error: "rate_limited" });
    assert.ok((sixth.retryAfterSec ?? 0) > 0, "Retry-After");
    assert.equal(r.sent.length, 5);
    // The same address on ANOTHER site has its own counter.
    const other = requestDeps({}, "reception");
    other.deps.consume = r.deps.consume;
    assert.equal((await handleResetRequest({ email: "known@example.com" }, "198.51.100.20", other.deps)).status, 200, "per (site, address)");
    // Unknown addresses are limited exactly the same (no oracle in the 429).
    const unk = requestDeps({}, "vox");
    const unkAsk = (ip: string) => handleResetRequest({ email: "ghost@example.com" }, ip, unk.deps);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await unkAsk(`192.0.2.${i}`)).status);
      unk.lim.clock.now += 61_000;
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429], "unknown address: the same 5-per-hour cap");
    // Per IP: 10 per hour across addresses.
    const ipr = requestDeps({}, "vox");
    const ipStatuses: number[] = [];
    for (let i = 0; i < 11; i++) ipStatuses.push((await handleResetRequest({ email: `a${i}@example.com` }, "203.0.113.77", ipr.deps)).status);
    assert.deepEqual(ipStatuses, [...Array(10).fill(200), 429], "11th from one IP: limited");
    assert.equal((await handleResetRequest({ email: "a99@example.com" }, "203.0.113.78", ipr.deps)).status, 200, "another IP is not");
    // The window passes: allowed again.
    ipr.lim.clock.now += 60 * 60_000;
    assert.equal((await handleResetRequest({ email: "a0@example.com" }, "203.0.113.77", ipr.deps)).status, 200);
    console.log("ok: request: 60 s cooldown (silent), 5/h per (site, address), 10/h per IP, the same for unknown addresses");
  }

  // ── request: bad input, limiter down ─────────────────────────────────
  {
    const r = requestDeps(ACCOUNTS, "vox");
    for (const body of [{}, { email: "" }, { email: "no-at-sign" }, { email: 42 }, null, "x", { email: "a b@example.com" }, { email: "known\0@example.com" }]) {
      assert.deepEqual(await handleResetRequest(body, "203.0.113.6", r.deps), { status: 400, body: { ok: false, error: "invalid_email" } });
    }
    assert.equal(r.lookups.length, 0, "no lookup for a malformed address");
    const down = requestDeps(ACCOUNTS, "vox", {
      consume: async () => {
        throw new Error("db down");
      },
    });
    const res = await handleResetRequest({ email: "known@example.com" }, "203.0.113.6", down.deps);
    assert.deepEqual([res.status, res.body], [429, { ok: false, error: "rate_limited" }], "fail closed");
    assert.equal(down.sent.length, 0);
    console.log("ok: request: malformed → 400 without a lookup; limiter down → 429, nothing sent");
  }

  // ── confirm ───────────────────────────────────────────────────────────
  {
    const TOKEN = newResetToken();
    const mk = (claim: (h: string, s: Site, p: string) => Promise<string | null>, site: Site = "vox") => {
      const calls: { tokenHash: string; site: Site; passwordHash: string }[] = [];
      const logs: LogEvent[] = [];
      const lim = fakeLimiter();
      const deps: ResetConfirmDeps = {
        consume: lim.consume,
        site: async () => site,
        hashPassword: async (p) => `hashed:${p.length}`,
        claimAndSet: async (tokenHash, s, passwordHash) => {
          calls.push({ tokenHash, site: s, passwordHash });
          return claim(tokenHash, s, passwordHash);
        },
        log: async (ev) => {
          logs.push(ev);
        },
      };
      return { deps, calls, logs, lim };
    };
    const INVALID = { status: 400, body: { ok: false, error: "invalid_token" } };

    // Valid.
    const ok = mk(async (h) => (h === hashResetToken(TOKEN) ? "u-vox" : null));
    assert.deepEqual(await handleResetConfirm({ token: TOKEN, newPassword: "new-pass-123" }, "203.0.113.9", ok.deps), {
      status: 200,
      body: { ok: true, signInRequired: true },
    });
    assert.deepEqual(ok.calls, [{ tokenHash: hashResetToken(TOKEN), site: "vox", passwordHash: "hashed:12" }], "claimed by HASH, on the current site");
    assert.ok(!JSON.stringify(ok.logs).includes(TOKEN) && !JSON.stringify(ok.logs).includes(hashResetToken(TOKEN)), "token / hash never logged");

    // Unknown / expired / used / another site's: the claim matches nothing → one generic error.
    const none = mk(async () => null);
    assert.deepEqual(await handleResetConfirm({ token: TOKEN, newPassword: "new-pass-123" }, "203.0.113.9", none.deps), INVALID);
    // Malformed tokens: the same error, no claim attempted.
    const shape = mk(async () => "should-not-be-called");
    for (const token of [undefined, "", "short", 42, `${TOKEN}x`, TOKEN.replace(/./, "+")]) {
      assert.deepEqual(await handleResetConfirm({ token, newPassword: "new-pass-123" }, "203.0.113.9", shape.deps), INVALID);
    }
    assert.equal(shape.calls.length, 0, "malformed: no claim");
    // Password rule = set-password's: under 8 / missing → too_short, nothing claimed.
    for (const newPassword of [undefined, "", "1234567"]) {
      assert.deepEqual(await handleResetConfirm({ token: TOKEN, newPassword }, "203.0.113.9", shape.deps), {
        status: 400,
        body: { ok: false, error: "too_short" },
      });
    }
    assert.equal(shape.calls.length, 0, "too short: the token is NOT used up");
    // Per-IP limit: 20 per hour.
    const lim = mk(async () => null);
    const st: number[] = [];
    for (let i = 0; i < 21; i++) st.push((await handleResetConfirm({ token: TOKEN, newPassword: "new-pass-123" }, "203.0.113.10", lim.deps)).status);
    assert.deepEqual(st, [...Array(20).fill(400), 429]);
    assert.equal((await handleResetConfirm({ token: TOKEN, newPassword: "new-pass-123" }, "203.0.113.11", lim.deps)).status, 400, "another IP is not limited");
    // Limiter down: fail closed.
    const down = mk(async () => "u");
    down.deps.consume = async () => {
      throw new Error("db down");
    };
    assert.equal((await handleResetConfirm({ token: TOKEN, newPassword: "new-pass-123" }, "203.0.113.12", down.deps)).status, 429);
    assert.equal(down.calls.length, 0);
    console.log("ok: confirm: valid → 200 signInRequired; unknown/expired/used/other-site/malformed → one invalid_token; too_short first; 20/h per IP");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

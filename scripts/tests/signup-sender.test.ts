// A site that cannot send its verification e-mail creates no account:
//   1. lib/site-email.ts siteSignupSenderReady for every site × env case
//      (pure), and signUpPath (the Google refusal's landing page);
//   2. reception is never refused: its verification and reset e-mails go out
//      from EMAIL_FROM, else the default sender (the REAL send functions, with
//      Resend faked in-process: nothing is sent), whatever EMAIL_FROM_VOX is;
//   3. the e-mail sign-up, the code resend and the reset request with a vox
//      sender unset, through the handlers with fake deps: the refusal shapes,
//      nothing looked up / counted / written / sent past the check, the
//      existing account's "exists" kept; the admin alert's key / severity /
//      body (no visitor address or IP);
//   4. the sign-up action sends "signup_unavailable" to /<locale>/signup?error=.
// The DB half (rows byte-identical, one alert for two attempts, Google):
// scripts/signup-sender-db.sh. Mock data only (example.com).
// Run with: npx tsx scripts/tests/signup-sender.test.ts
import { sentEmails } from "./lib/email-render-harness";

import assert from "node:assert/strict";

import type { Site } from "../../lib/sites";
import { RESET_PASSWORD_PATH } from "../../lib/password-reset/policy";

const VOX_FROM = "Vox Tamara <noreply@vox.example.com>";
const LEADS_FROM = "Leads <noreply@leads.example.com>";

async function main() {
  for (const k of ["EMAIL_FROM_VOX", "EMAIL_FROM_LEADS", "SITES_LIVE", "SITE_HOSTS"]) delete process.env[k];
  const se = await import("../../lib/site-email");
  const { signUpPath } = await import("../../lib/auth/sign-in-path");
  const alerts: { key: string; subject: string; body: string; dedupMs: number; severity?: string }[] = [];
  const lines: string[] = [];
  se.siteEmailDeps.alert = async (a) => {
    alerts.push(a);
    return true;
  };
  se.siteEmailDeps.log = (l) => void lines.push(l);

  // ── 1. The pure check, every site × env case ──────────────────────────
  {
    const envs: [string, Record<string, string | undefined>][] = [
      ["nothing set", {}],
      ["EMAIL_FROM only", { EMAIL_FROM: "Tamara <noreply@example.com>" }],
      ["EMAIL_FROM_VOX only", { EMAIL_FROM_VOX: VOX_FROM }],
      ["EMAIL_FROM_LEADS only", { EMAIL_FROM_LEADS: LEADS_FROM }],
      ["blank site senders", { EMAIL_FROM_VOX: "   ", EMAIL_FROM_LEADS: "" }],
      ["all set", { EMAIL_FROM: "Tamara <noreply@example.com>", EMAIL_FROM_VOX: VOX_FROM, EMAIL_FROM_LEADS: LEADS_FROM }],
    ];
    const want: Record<string, Record<Site, boolean>> = {
      "nothing set": { reception: true, vox: false, leads: false },
      "EMAIL_FROM only": { reception: true, vox: false, leads: false },
      "EMAIL_FROM_VOX only": { reception: true, vox: true, leads: false },
      "EMAIL_FROM_LEADS only": { reception: true, vox: false, leads: true },
      "blank site senders": { reception: true, vox: false, leads: false },
      "all set": { reception: true, vox: true, leads: true },
    };
    for (const [label, env] of envs) {
      for (const site of ["reception", "vox", "leads"] as const) {
        assert.equal(se.siteSignupSenderReady(site, env), want[label][site], `${site} / ${label}`);
      }
    }
    assert.equal(alerts.length + lines.length, 0, "the check is pure: no log, no alert");
    assert.equal(signUpPath("vox", "fr"), "/fr/inscription");
    assert.equal(signUpPath("vox", "en"), "/en/inscription");
    assert.equal(signUpPath("vox", "he"), "/fr/inscription", "vox has no Hebrew: fr");
    assert.equal(signUpPath("reception", "he"), "/he/signup");
    assert.equal(signUpPath("leads", "en"), "/en/signup", "leads: reception's pages");
    console.log("ok: 1. siteSignupSenderReady: reception always; vox / leads only with their own non-blank sender (EMAIL_FROM never counts); pure");
  }

  // ── 2. Reception is never refused (EMAIL_FROM, else the default) ──────
  {
    const e = await import("../../lib/email");
    process.env.EMAIL_FROM_VOX = "";
    for (const from of ["Tamara <noreply@example.test>", undefined]) {
      if (from) process.env.EMAIL_FROM = from;
      else delete process.env.EMAIL_FROM;
      sentEmails.length = 0;
      const v = await e.sendVerificationEmail("owner@example.com", "1234", "fr", "reception");
      const r = await e.sendPasswordResetEmail("owner@example.com", `https://app.example.com${RESET_PASSWORD_PATH.reception}#token=MOCK`, "fr", "reception");
      assert.equal(v.ok, true, `reception verification sent (EMAIL_FROM ${from ? "set" : "unset"})`);
      assert.equal(r.ok, true, `reception reset sent (EMAIL_FROM ${from ? "set" : "unset"})`);
      assert.equal(sentEmails.length, 2);
      for (const m of sentEmails) {
        if (from) assert.equal(m.from, from);
        else assert.ok(typeof m.from === "string" && m.from.length > 0, "the default sender");
      }
    }
    // The same functions refuse vox without its sender (the defect's trigger).
    assert.deepEqual(await e.sendVerificationEmail("owner@example.com", "1234", "fr", "vox"), { ok: false, error: "site_sender_not_configured" });
    process.env.EMAIL_FROM = "Tamara <noreply@example.test>";
    delete process.env.EMAIL_FROM_VOX;
    alerts.length = 0;
    lines.length = 0;
    console.log("ok: 2. reception: verification + reset sent from EMAIL_FROM, else the default sender, with EMAIL_FROM_VOX unset");
  }

  // ── 3. The handlers with a vox sender unset ───────────────────────────
  const { signupWithEmail } = await import("../../lib/verification-limits/signup");
  const { handleResendCode } = await import("../../lib/verification-limits/resend");
  const headers = new Headers({ "x-real-ip": "203.0.113.7" });
  const { handleResetRequest } = await import("../../lib/password-reset/request");
  const calls: string[] = [];
  type Existing = { id: string; passwordHash: string; emailVerified: boolean; locale: string | null; olderThanCodeTtl: boolean };
  const signupDeps = (site: Site, existing: Existing | null = null) => ({
    consume: async () => {
      calls.push("consume");
      return { ok: true as const };
    },
    site: async () => site,
    findUser: async () => {
      calls.push("findUser");
      return existing;
    },
    hashPassword: async () => {
      calls.push("hash");
      return "mock-hash";
    },
    provision: async () => {
      calls.push("provision");
      return { id: "00000000-0000-4000-8000-0000000000e1" };
    },
    createCode: async (_userId: string, o?: { gate?: () => Promise<boolean> }) => {
      if (o?.gate && !(await o.gate())) return { ok: false, reason: "capped" };
      calls.push("createCode");
      return { ok: true, code: "123456" };
    },
    send: async () => {
      calls.push("send");
      return { ok: true };
    },
    ownsSomething: async () => false,
    deleteUser: async () => {
      calls.push("delete");
    },
    sendOwnerNotice: async () => {
      calls.push("notice");
      return { ok: true };
    },
    alert: async () => {},
    log: async () => {},
    defer: () => false,
    env: { AUTH_SECRET: "mock-secret" },
  });
  const verifiedAccount: Existing = { id: "00000000-0000-4000-8000-0000000000e9", passwordHash: "x", emailVerified: true, locale: "fr", olderThanCodeTtl: true };
  const input = { email: "visitor@example.com", password: "mock-password-123", locale: "fr", ip: "203.0.113.7" };
  {
    calls.length = 0;
    assert.deepEqual(await signupWithEmail(input, signupDeps("vox")), { ok: false, error: "signup_unavailable" });
    assert.deepEqual(calls, ["consume"], "vox unset: no lookup, no hash, no account, no code, no e-mail");
    assert.equal(alerts.length, 1);
    const [a] = alerts;
    assert.match(a.key, /^signup_sender_missing:vox:\d{4}-\d{2}-\d{2}$/);
    assert.equal(a.key, `signup_sender_missing:vox:${new Date().toISOString().slice(0, 10)}`);
    assert.equal(a.severity, "warning");
    assert.equal(a.dedupMs, 24 * 60 * 60 * 1000);
    assert.ok(a.body.startsWith("vox sign-up attempted but EMAIL_FROM_VOX is unset"), a.body);
    assert.doesNotMatch(a.subject + a.body + lines.join("\n"), /visitor|example\.com|203\.0\.113/, "never the visitor's address or IP");
    // leads (once live) names its own variable.
    process.env.SITES_LIVE = "leads";
    alerts.length = 0;
    assert.deepEqual(await signupWithEmail(input, signupDeps("leads")), { ok: false, error: "signup_unavailable" });
    assert.ok(alerts[0].body.startsWith("leads sign-up attempted but EMAIL_FROM_LEADS is unset"));
    assert.match(alerts[0].key, /^signup_sender_missing:leads:/);
    delete process.env.SITES_LIVE;
    // Neutral sign-up: the check comes BEFORE the lookup, so an existing
    // account gets the SAME answer as a new address, and no owner notice.
    for (const existing of [verifiedAccount, { ...verifiedAccount, passwordHash: "" }]) {
      calls.length = 0;
      assert.deepEqual(await signupWithEmail(input, signupDeps("vox", existing)), { ok: false, error: "signup_unavailable" });
      assert.deepEqual(calls, ["consume"], "existing: no lookup, no notice");
    }
    // Reception: as today.
    calls.length = 0;
    assert.equal((await signupWithEmail(input, signupDeps("reception"))).ok, true);
    assert.deepEqual(calls, ["consume", "hash", "findUser", "provision", "consume", "createCode", "send"]);
    // The sender set: vox signs up as today.
    process.env.EMAIL_FROM_VOX = VOX_FROM;
    calls.length = 0;
    assert.equal((await signupWithEmail(input, signupDeps("vox"))).ok, true);
    assert.deepEqual(calls, ["consume", "hash", "findUser", "provision", "consume", "createCode", "send"]);
    // An existing verified vox account with the sender set: the owner notice.
    calls.length = 0;
    assert.equal((await signupWithEmail(input, signupDeps("vox", verifiedAccount))).ok, true);
    assert.deepEqual(calls, ["consume", "hash", "findUser", "consume", "notice"]);
    delete process.env.EMAIL_FROM_VOX;
    alerts.length = 0;
    console.log("ok: 3a. e-mail sign-up, vox unset → signup_unavailable before the lookup (new = existing); one warning alert (key per site+day, names the env var, no visitor data); reception + vox-with-sender: code / owner notice");
  }
  {
    const resendDeps = (site: Site) => ({
      consume: async () => {
        calls.push("consume");
        return { ok: true as const };
      },
      site: async () => site,
      findUser: async () => {
        calls.push("findUser");
        return { id: "00000000-0000-4000-8000-0000000000e2", emailVerified: false, locale: "fr" };
      },
      createCode: async (_userId: string, o?: { gate?: () => Promise<boolean> }) => {
        if (o?.gate && !(await o.gate())) return { ok: false, reason: "capped" };
        calls.push("createCode");
        return { ok: true, code: "123456" };
      },
      send: async () => {
        calls.push("send");
        return { ok: true };
      },
      log: async () => {},
      defer: () => false,
      env: { AUTH_SECRET: "mock-secret" },
    });
    calls.length = 0;
    alerts.length = 0;
    const neutral = { status: 200, body: { ok: true } };
    assert.deepEqual(await handleResendCode({ body: { email: "visitor@example.com" }, headers }, resendDeps("vox")), neutral);
    assert.equal(calls.length, 0, "vox unset: no cooldown / limiter slot, no lookup, no code, nothing sent");
    assert.equal(alerts.length, 1);
    assert.ok(alerts[0].key.startsWith("signup_sender_missing:vox:"), "the sign-up's key");
    assert.deepEqual(await handleResendCode({ body: { email: "visitor@example.com" }, headers }, resendDeps("reception")), neutral);
    assert.deepEqual(calls, ["consume", "findUser", "consume", "consume", "consume", "createCode", "send"], "reception: per-IP, lookup, then (deferred) the cooldown, the ceiling, the daily cap, the code, the send");
    calls.length = 0;
    assert.deepEqual((await handleResendCode({ body: { email: "nope" }, headers }, resendDeps("vox"))).body, { ok: true }, "always 200");
    console.log("ok: 3b. resend, vox unset → the neutral 200 { ok: true }, nothing counted / looked up / created / sent; reception as today");
  }
  {
    const issued: string[] = [];
    const resetDeps = (site: Site) => ({
      consume: async () => {
        calls.push("consume");
        return { ok: true as const };
      },
      site: async () => site,
      findUser: async () => {
        calls.push("findUser");
        return { id: "00000000-0000-4000-8000-0000000000e3", locale: "fr" };
      },
      issueToken: async (userId: string) => {
        issued.push(userId);
      },
      send: async () => {
        calls.push("send");
        return { ok: true };
      },
      log: async () => {},
      defer: () => false,
    });
    calls.length = 0;
    alerts.length = 0;
    const neutral = { status: 200, body: { ok: true } };
    assert.deepEqual(await handleResetRequest({ email: "visitor@example.com" }, "203.0.113.8", resetDeps("vox")), neutral);
    assert.equal(calls.length, 0, "vox unset: no limiter slot, no lookup, nothing sent");
    assert.equal(issued.length, 0, "vox unset: NO token");
    assert.equal(alerts.length, 1);
    assert.ok(alerts[0].key.startsWith("signup_sender_missing:vox:"));
    assert.ok(alerts[0].body.startsWith("vox password reset request attempted but EMAIL_FROM_VOX is unset"));
    assert.deepEqual(await handleResetRequest({ email: "visitor@example.com" }, "203.0.113.8", resetDeps("reception")), neutral);
    assert.equal(issued.length, 1, "reception: a token as today");
    assert.ok(calls.includes("send"));
    console.log("ok: 3c. reset request, vox unset → the same 200 { ok: true }, no token, nothing sent; reception as today");
  }

  // ── 4. The sign-up action's bounce ────────────────────────────────────
  {
    const { emailSignupAction, signupErrorPath } = await import("../../lib/auth/email-signup-action");
    assert.equal(signupErrorPath("en", "signup_unavailable", "reception"), "/en/signup?error=signup_unavailable");
    let to = "";
    await emailSignupAction(new FormData(), { locale: "fr", ip: "203.0.113.9" }, {
      signup: async () => ({ ok: false, error: "signup_unavailable" }),
      redirect: ((u: string) => {
        to = u;
        throw new Error("redirected");
      }) as never,
    }).catch(() => {});
    assert.equal(to, "/fr/signup?error=signup_unavailable");
    console.log("ok: 4. the sign-up action: signup_unavailable → /<locale>/signup?error=signup_unavailable, no sign-in");
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

// The neutral sign-up's two e-mails, rendered by the REAL lib/email.ts
// functions (Resend faked in-process: nothing is sent; next-intl over
// messages/<locale>.json):
//   1. the owner notice (sendSignupAttemptEmail) to an address that already
//      has a verified account: the VP's sentence in fr / he / en, the sign-in
//      and reset links on the account's site; a Google-only account reads
//      "connectez-vous avec Google" and gets NO reset link; the site's own
//      sender (vox: EMAIL_FROM_VOX, refused when unset);
//   2. the verification code e-mail states the code's length (6) and its TTL
//      (15 min) from lib/verify-code.ts, in fr / he / en.
// Mock data only (example.com). Run with:
//   npx tsx scripts/tests/signup-attempt-email.test.ts
import { sentEmails } from "./lib/email-render-harness";

import assert from "node:assert/strict";

const VOX_FROM = "Vox Tamara <noreply@vox.example.com>";

async function main() {
  for (const k of ["EMAIL_FROM_VOX", "EMAIL_FROM_LEADS", "SITES_LIVE", "SITE_HOSTS"]) delete process.env[k];
  const se = await import("../../lib/site-email");
  se.siteEmailDeps.alert = async () => true;
  se.siteEmailDeps.log = () => {};
  const e = await import("../../lib/email");
  const { CODE_LENGTH, CODE_TTL_MINUTES } = await import("../../lib/verify-code");
  const { checkInboxLinks } = await import("../../lib/auth/check-inbox");
  const text = (m: unknown) => JSON.stringify(m);
  const last = () => sentEmails.at(-1) as { from: string; to: string[]; subject: string; text: string; html: string };

  // ── 1. The owner notice ──────────────────────────────────────────────
  const SENTENCE = {
    fr: "Quelqu'un a essayé de créer un compte avec votre adresse : connectez-vous, ou réinitialisez votre mot de passe.",
    en: "Someone tried to create an account with your address: sign in, or reset your password.",
    he: "מישהו ניסה ליצור חשבון עם הכתובת שלכם: התחברו, או אפסו את הסיסמה.",
  } as const;
  const GOOGLE = {
    fr: "Quelqu'un a essayé de créer un compte avec votre adresse : connectez-vous avec Google.",
    en: "Someone tried to create an account with your address: sign in with Google.",
    he: "מישהו ניסה ליצור חשבון עם הכתובת שלכם: התחברו עם Google.",
  } as const;
  for (const l of ["fr", "en", "he"] as const) {
    sentEmails.length = 0;
    const r = await e.sendSignupAttemptEmail("owner@example.com", l, "reception", false);
    assert.equal(r.ok, true, l);
    const m = last();
    assert.deepEqual(m.to, ["owner@example.com"]);
    assert.equal(m.from, "Tamara <noreply@example.test>", `${l}: reception's sender`);
    assert.ok(m.text.includes(SENTENCE[l]), `${l}: the VP's sentence: ${m.text}`);
    const links = checkInboxLinks("reception", l);
    assert.ok(m.text.includes(links.signIn) && m.html.includes(links.signIn), `${l}: the sign-in link`);
    assert.ok(m.text.includes(links.forgot) && m.html.includes(links.forgot), `${l}: the reset link`);
    assert.doesNotMatch(text(m), /\b\d{6}\b/, `${l}: no code in the notice`);
    if (l === "he") assert.match(m.html, /dir="rtl"/);

    sentEmails.length = 0;
    await e.sendSignupAttemptEmail("google-owner@example.com", l, "reception", true);
    const g = last();
    assert.ok(g.text.includes(GOOGLE[l]), `${l}: Google wording: ${g.text}`);
    assert.ok(!g.text.includes(SENTENCE[l]), `${l}: not the password sentence`);
    assert.ok(!g.text.includes(links.forgot) && !g.html.includes(links.forgot), `${l}: a Google-only account gets no reset link`);
    assert.ok(g.text.includes(links.signIn), `${l}: the sign-in link`);
  }
  // Vox: its own sender and its own paths; refused when the sender is unset.
  sentEmails.length = 0;
  assert.deepEqual(await e.sendSignupAttemptEmail("owner@example.com", "fr", "vox", false), { ok: false, error: "site_sender_not_configured" });
  assert.equal(sentEmails.length, 0, "vox without its sender: nothing sent");
  process.env.EMAIL_FROM_VOX = VOX_FROM;
  await e.sendSignupAttemptEmail("owner@example.com", "en", "vox", false);
  const v = last();
  assert.equal(v.from, VOX_FROM);
  assert.ok(v.text.includes(checkInboxLinks("vox", "en").signIn) && v.text.includes(checkInboxLinks("vox", "en").forgot), "vox links");
  assert.match(v.subject, /Vox Tamara/, "vox brand");
  delete process.env.EMAIL_FROM_VOX;
  console.log("ok 1. owner notice: the VP's sentence fr / he / en, Google wording without a reset link, the site's sender and links");

  // ── 2. The code e-mail states the length and the TTL ─────────────────
  assert.equal(CODE_LENGTH, 6);
  assert.equal(CODE_TTL_MINUTES, 15);
  const want = {
    fr: ["code à 6 chiffres", "Ce code expire dans 15 minutes."],
    en: ["6-digit code", "This code expires in 15 minutes."],
    he: ["הקוד בן 6 הספרות", "הקוד תקף ל-15 דקות."],
  } as const;
  for (const l of ["fr", "en", "he"] as const) {
    sentEmails.length = 0;
    await e.sendVerificationEmail("new@example.com", "123456", l, "reception");
    const m = last();
    for (const w of want[l]) assert.ok(m.text.includes(w) && m.html.includes(w), `${l}: "${w}" in ${m.text}`);
    assert.ok(m.text.includes("123456") && m.subject.includes("123456"));
    assert.doesNotMatch(m.text, /4 chiffres|4-digit|4 הספרות/);
  }
  console.log("ok 2. code e-mail: 6 digits and the 15-minute TTL stated, fr / he / en");
  console.log("signup-attempt-email: all assertions passed");
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);

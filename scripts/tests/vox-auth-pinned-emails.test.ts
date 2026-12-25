// The vox account e-mails while auth is pinned to reception (AUTH_URL set,
// SITE_HOSTS listing vox: prod until ops stage 2), MEASURED with the REAL
// send functions (Resend faked in-process, nothing is sent):
//   (b) the sign-up verification e-mail carries the 4-digit code and ONE link,
//       the bare code page on vox: never a reception URL for a vox account,
//       never the address nor the code in the link;
//   (c) the password-reset link (lib/password-reset/policy.ts
//       passwordResetLink → lib/site-url.ts siteBaseUrl) is on the vox
//       origin: siteBaseUrl reads SITE_HOSTS, never AUTH_URL.
// Neither needs the auth gate (lib/auth/site-auth.ts siteAuthAvailable).
// Mock data only (example.com). Run with:
//   npx tsx scripts/tests/vox-auth-pinned-emails.test.ts
import { sentEmails } from "./lib/email-render-harness";

import assert from "node:assert/strict";

const RECEPTION = "aitamara.example.com";
const VOX = "vox.aitamara.example.com";

async function main() {
  process.env.SITE_HOSTS = `reception=${RECEPTION};vox=${VOX}`;
  process.env.AUTH_URL = `https://${RECEPTION}`;
  process.env.NEXTAUTH_URL = `https://${RECEPTION}`;
  process.env.APP_URL = `https://${RECEPTION}`;
  process.env.EMAIL_FROM_VOX = "Vox Tamara <noreply@vox.example.com>";
  const { perHostAuth } = await import("../../lib/auth/site-auth");
  assert.equal(perHostAuth(), false, "auth is pinned to reception");
  const e = await import("../../lib/email");
  const { passwordResetLink } = await import("../../lib/password-reset/policy");
  const { siteBaseUrl } = await import("../../lib/site-url");

  // (b) the verification code e-mail: the code page on vox, bare, and no other URL.
  for (const locale of ["fr", "en"]) {
    sentEmails.length = 0;
    await e.sendVerificationEmail("a@example.com", "1234", locale, "vox");
    assert.equal(sentEmails.length, 1, `(b) ${locale}: sent`);
    const m = sentEmails[0];
    for (const [part, body] of [["text", m.text], ["html", m.html], ["subject", m.subject]] as const) {
      const urls = [...body.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((x) => x[0]);
      assert.deepEqual(urls, part === "subject" ? [] : [`https://${VOX}/${locale}/verification`], `(b) ${locale} ${part}: the bare code page on vox, nothing in the link`);
    }
    assert.match(m.text, /1234/, `(b) ${locale}: the code`);
    assert.match(m.html, />\s*1234\s*</, `(b) ${locale}: the digits side by side, nothing between them`);
    assert.match(m.text, /^\s*1234\s*$/m, `(b) ${locale}: alone on their line in the plain text`);
  }

  // Reception's and leads' e-mails, and the Hebrew one: no such line (their exact bytes: site4-emails-render, site10-leads-emails).
  process.env.EMAIL_FROM = "Tamara <noreply@example.com>";
  process.env.EMAIL_FROM_LEADS = "Leads <noreply@leads.example.com>";
  for (const [site, locale] of [["reception", "fr"], ["reception", "en"], ["reception", "he"], ["leads", "fr"], ["leads", "en"], ["vox", "he"]] as const) {
    sentEmails.length = 0;
    await e.sendVerificationEmail("a@example.com", "1234", locale, site);
    assert.equal(sentEmails.length, 1, `(b) ${site} ${locale}: sent`);
    assert.doesNotMatch(`${sentEmails[0].text}${sentEmails[0].html}`, /https?:\/\/|pageClosed|38px/, `(b) ${site} ${locale}: as it was`);
  }

  // (c) the password-reset link: on vox.
  assert.equal(siteBaseUrl("vox"), `https://${VOX}`, "(c) siteBaseUrl(vox) ignores AUTH_URL");
  for (const locale of ["fr", "en"] as const) {
    const link = passwordResetLink("vox", locale, "MOCKTOKEN");
    assert.equal(new URL(link).origin, `https://${VOX}`, `(c) ${locale}: the reset link is on vox`);
    sentEmails.length = 0;
    await e.sendPasswordResetEmail("a@example.com", link, locale, "vox");
    const m = sentEmails[0];
    assert.ok(m, `(c) ${locale}: sent`);
    const urls = [...`${m.text}\n${m.html}`.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((x) => new URL(x[0]).host);
    assert.ok(urls.length > 0, `(c) ${locale}: the e-mail holds the link`);
    for (const h of urls) assert.equal(h, VOX, `(c) ${locale}: every URL in the e-mail is on vox (saw ${h})`);
  }
  console.log("vox-auth-pinned-emails: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

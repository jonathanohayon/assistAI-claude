// SITE7: the password-reset e-mail (lib/email.ts sendPasswordResetEmail),
// rendered by the REAL send function with Resend faked in-process (nothing
// is sent) and the admin alert injected (nothing is alerted):
//   - vox (fr / en): from EMAIL_FROM_VOX, "Vox Tamara" in the {brand} slots,
//     the given vox link in the button and the text;
//   - reception: "Tamara", from EMAIL_FROM; Hebrew renders right-to-left;
//   - vox with EMAIL_FROM_VOX unset: refused, nothing sent, the SITE4 alert;
//   - no RESEND_API_KEY: the console fallback never prints the link.
// Mock data only (example.com). The token here is a fixed mock string.
// Run with: npx tsx scripts/tests/site7-password-reset-email.test.ts
import { sentEmails } from "./lib/email-render-harness";

import assert from "node:assert/strict";

import { RESET_PASSWORD_PATH as R } from "../../lib/password-reset/policy";

const VOX_FROM = "Vox Tamara <noreply@vox.example.com>";
const MOCK = "MOCK".repeat(10) + "abc"; // 43 characters, not a real token
const VOX_LINK = (l: string) => `https://vox.example.com${R.vox(l as "fr" | "en")}#token=${MOCK}`;

async function main() {
  process.env.SITE_HOSTS = "reception=app.example.com;vox=vox.example.com";
  const { siteEmailDeps } = await import("../../lib/site-email");
  const alerts: { key: string }[] = [];
  const lines: string[] = [];
  siteEmailDeps.alert = async (a) => {
    alerts.push(a);
    return true;
  };
  siteEmailDeps.log = (l) => {
    lines.push(l);
  };
  const e = await import("../../lib/email");

  // ── no RESEND_API_KEY: the fallback never prints the link ─────────────
  {
    const key = process.env.RESEND_API_KEY;
    delete process.env.RESEND_API_KEY;
    const printed: string[] = [];
    const warn = console.warn;
    console.warn = (...a: unknown[]) => void printed.push(a.map(String).join(" "));
    try {
      const r = await e.sendPasswordResetEmail("a@example.com", `https://app.example.com${R.reception}#token=${MOCK}`, "fr", "reception");
      assert.deepEqual(r, { ok: true, fallback: "console_log" });
    } finally {
      console.warn = warn;
      process.env.RESEND_API_KEY = key;
    }
    assert.ok(printed.length > 0, "the fallback says something");
    assert.ok(!printed.join("\n").includes(MOCK) && !printed.join("\n").includes("#token="), "never the token");
    console.log("ok: no Resend key: the console fallback omits the link");
  }

  // ── vox fr / en ───────────────────────────────────────────────────────
  process.env.EMAIL_FROM_VOX = VOX_FROM;
  sentEmails.length = 0;
  for (const l of ["fr", "en"]) {
    assert.ok((await e.sendPasswordResetEmail("a@example.com", VOX_LINK(l), l, "vox")).ok);
  }
  assert.equal(sentEmails.length, 2);
  const [fr, en] = sentEmails;
  for (const [m, l] of [[fr, "fr"], [en, "en"]] as const) {
    assert.equal(m.from, VOX_FROM, `${l}: the vox sender`);
    assert.deepEqual(m.to, ["a@example.com"]);
    assert.ok(m.html.includes(`href="${VOX_LINK(l)}"`), `${l}: the button is the vox link`);
    assert.ok(m.text.includes(VOX_LINK(l)), `${l}: the text carries the link`);
    assert.ok(m.subject.includes("Vox Tamara"), `${l}: the brand in the subject`);
    assert.ok(m.text.includes("Vox Tamara"), `${l}: the brand in the body`);
    assert.ok(!/\{brand\}/.test(m.subject + m.text + m.html), `${l}: no raw placeholder`);
    assert.ok(m.html.includes('dir="ltr"'));
    assert.doesNotMatch(m.html + m.text, /aitamara\.com|app\.example\.com/, `${l}: no reception link`);
  }
  assert.equal(fr.subject, "Réinitialiser votre mot de passe Vox Tamara");
  assert.equal(en.subject, "Reset your Vox Tamara password");
  assert.ok(fr.text.includes("30 minutes") && en.text.includes("30 minutes"), "the expiry is stated");
  assert.equal(alerts.length, 0);
  console.log("ok: vox fr/en: EMAIL_FROM_VOX, \"Vox Tamara\", the vox link in button and text");

  // ── reception (fr, he) ────────────────────────────────────────────────
  sentEmails.length = 0;
  await e.sendPasswordResetEmail("a@example.com", `https://app.example.com${R.reception}#token=${MOCK}`, "fr", "reception");
  await e.sendPasswordResetEmail("a@example.com", `https://app.example.com${R.reception}#token=${MOCK}`, "he", "reception");
  assert.equal(sentEmails[0].from, "Tamara <noreply@example.test>", "reception: EMAIL_FROM");
  assert.equal(sentEmails[0].subject, "Réinitialiser votre mot de passe Tamara");
  assert.ok(sentEmails[1].html.includes('dir="rtl"'), "Hebrew: right-to-left");
  assert.ok(!sentEmails.some((m) => m.subject.includes("Vox")), "reception: never the vox brand");
  console.log("ok: reception: Tamara, EMAIL_FROM; Hebrew RTL-ready");

  // ── vox with its sender unset: refused ────────────────────────────────
  delete process.env.EMAIL_FROM_VOX;
  sentEmails.length = 0;
  const r = await e.sendPasswordResetEmail("a@example.com", VOX_LINK("fr"), "fr", "vox");
  assert.deepEqual(r, { ok: false, error: "site_sender_not_configured" });
  assert.equal(sentEmails.length, 0, "nothing sent, never from reception's sender");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].key, "site4_email_sender_missing:vox");
  assert.ok(lines.some((l) => l.includes("password_reset e-mail refused for site vox")));
  assert.ok(!lines.join("\n").includes(MOCK) && !JSON.stringify(alerts).includes(MOCK), "no token in the log or the alert");
  console.log("ok: vox with EMAIL_FROM_VOX unset: refused, nothing sent, one alert");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

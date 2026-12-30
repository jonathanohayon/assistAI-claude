// SITE4: every account e-mail of lib/email.ts, rendered by the REAL send
// functions with Resend faked in-process (nothing is sent) and the admin
// alert injected (nothing is alerted):
//   1. reception, SITE_HOSTS unset: the 33 payloads (11 e-mails × fr/he/en)
//      are BYTE-IDENTICAL to the ones origin/main rendered before SITE4
//      (fixtures/site4-reception-emails.json, recorded from main with these
//      exact inputs; the amounts follow lib/money.ts): links, subjects,
//      bodies, footers and sender;
//   2. reception with SITE_HOSTS set: the same e-mails, links on reception's
//      canonical origin;
//   3. a vox account: vox links, "Vox Tamara" in the {brand} slots only, sent
//      from EMAIL_FROM_VOX; with a sentinel brand the render equals
//      reception's except those slots, the links and the sender, so the
//      persona's name ("Tamara", every site) and the customer's own words are
//      untouched;
//   4. a vox / leads e-mail with its sender unset: refused, nothing sent, one
//      console line, one admin alert (deduplicated per site per day).
// Mock data only (example.com / example.test).
// Run with: npx tsx scripts/tests/site4-emails-render.test.ts
import { sentEmails } from "./lib/email-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { publicAppOrigin, reminderBillingUrl } from "../../lib/renewal-reminder";
import type { Site } from "../../lib/sites";

const FIXTURE = new URL("./fixtures/site4-reception-emails.json", import.meta.url);
const SITE_HOSTS = "reception=app.example.com,www.app.example.com;leads=leads.example.com;vox=vox.example.com";
const VOX_FROM = "Vox Tamara <noreply@vox.example.com>";

type Email = typeof import("../../lib/email");

/** The 11 account e-mails in the three locales: the exact inputs the fixture was recorded with. */
async function renderAll(e: Email, site: Site): Promise<void> {
  const feats = { calendar: true, crm: true, whatsapp_recap: true } as never;
  for (const locale of ["fr", "he", "en"]) {
    await e.sendVerificationEmail("a@example.com", "1234", locale, site);
    await e.sendTrialWarningEmail("a@example.com", { phoneNumber: "+972500000000", minutesLeft: 2880, locale, warningDays: 2, site });
    await e.sendTrialDeletedEmail("a@example.com", { phoneNumber: null, locale, site });
    await e.sendWelcomeEmail("a@example.com", {
      personName: "Dana",
      phoneNumber: "+972500000000",
      planKey: "premium",
      features: feats,
      trialEndsAt: new Date("2026-12-01T10:00:00Z"),
      locale,
      site,
    });
    await e.sendSubscriptionConfirmationEmail("a@example.com", { planKey: "premium", period: "monthly", amount: 99, currency: "EUR", personName: "Dana", locale, site });
    await e.sendNotificationTestEmail("a@example.com", { locale, site });
    await e.sendOwnerRecapEmail("a@example.com", {
      forOwner: "Name: Tamara Cohen\nReason: Tamara",
      fromNumber: "+15550100001",
      businessName: "Tamara Salon",
      locale,
      site,
    });
    await e.sendContactCodeEmail("a@example.com", { code: "123456", locale, site });
    const wl = locale as "fr" | "he" | "en";
    await e.sendUsageWarningEmail("a@example.com", { locale: wl, entry: "reception", threshold: 80, usedMinutes: 80, includedMinutes: 100, overageRate: "0.39 €", site });
    await e.sendOrderConfirmationEmail("a@example.com", {
      lines: [{ kind: "base", product: "reception_multi", period: "monthly", amount: 169 }],
      period: "monthly",
      amount: 169,
      currency: "EUR",
      locale,
      site,
    });
    await e.sendRenewalReminderEmail("a@example.com", { locale: wl, paidUntil: new Date("2026-12-01T10:00:00Z"), link: reminderBillingUrl(site, wl, publicAppOrigin(site)), site });
  }
}

async function main() {
  // The fixture was recorded with the trial e-mails' button: reception with
  // checkout OPEN (VP 07/12: closed → no button; vox is ALWAYS closed and its
  // warning says the number is released at the pause:
  // scripts/tests/readiness-trial-emails.test.ts).
  process.env.PLAN_CHECKOUT = "on";
  delete process.env.SITE_HOSTS;
  delete process.env.APP_URL;
  delete process.env.EMAIL_FROM_VOX;
  delete process.env.EMAIL_FROM_LEADS;
  const { siteEmailDeps } = await import("../../lib/site-email");
  const alerts: { key: string; subject: string; body: string; dedupMs: number }[] = [];
  const lines: string[] = [];
  siteEmailDeps.alert = async (a) => {
    alerts.push(a);
    return true;
  };
  siteEmailDeps.log = (l) => {
    lines.push(l);
  };
  const e = await import("../../lib/email");

  // ── 1. Reception, SITE_HOSTS unset: byte-identical to main ─────────────
  const golden = JSON.parse(readFileSync(FIXTURE, "utf8")) as unknown[];
  assert.equal(golden.length, 33, "the fixture holds 33 payloads");
  await renderAll(e, "reception");
  assert.equal(sentEmails.length, 33, "reception: 33 sent");
  for (let i = 0; i < 33; i++) assert.ok(JSON.stringify(sentEmails[i]) === JSON.stringify(golden[i]), `reception payload #${i} unchanged`);
  assert.equal(alerts.length, 0, "reception: no alert");
  // Today's exact links, pinned.
  const all = JSON.stringify(sentEmails);
  assert.ok(all.includes('href=\\"https://aitamara.com/dashboard/billing\\"'), "trial billing button");
  assert.ok(all.includes('href=\\"https://aitamara.com/dashboard\\"'), "dashboard button");
  assert.ok(sentEmails.every((m) => m.from === "Tamara <noreply@example.test>"), "reception: EMAIL_FROM");
  console.log("ok: reception with SITE_HOSTS unset = main, byte for byte (33 payloads)");

  // ── 2. Reception with SITE_HOSTS set: its canonical origin ─────────────
  process.env.SITE_HOSTS = SITE_HOSTS;
  sentEmails.length = 0;
  await renderAll(e, "reception");
  assert.equal(sentEmails.length, 33);
  for (let i = 0; i < 33; i++) {
    // The link and its display text ("aitamara.com/dashboard →") move to the first host.
    const want = JSON.stringify(golden[i]).replace(/aitamara\.com\/((fr|he|en)\/)?dashboard/g, "app.example.com/$1dashboard");
    assert.ok(JSON.stringify(sentEmails[i]) === want, `reception #${i}: only the origin changes`);
  }
  console.log("ok: reception with SITE_HOSTS set: links on reception's first host, nothing else changes");

  // ── 3. A vox account ───────────────────────────────────────────────────
  process.env.EMAIL_FROM_VOX = ` ${VOX_FROM} `;
  sentEmails.length = 0;
  await renderAll(e, "vox");
  assert.equal(sentEmails.length, 33, "vox: 33 sent");
  for (const [i, m] of sentEmails.entries()) {
    assert.equal(m.from, VOX_FROM, `vox #${i}: EMAIL_FROM_VOX (trimmed), never reception's`);
    const dump = `${m.subject}\n${m.text}\n${m.html}`;
    // Every link to the app is on vox, never on reception.
    assert.doesNotMatch(dump, /https:\/\/(app\.example\.com|aitamara\.com)\/(fr\/|he\/|en\/)?dashboard/, `vox #${i}: no reception link`);
  }
  const vox = JSON.stringify(sentEmails);
  const voxPayloads = sentEmails.slice();

  // The brand is an explicit placeholder, never a text replace: with a
  // sentinel brand, the vox render is the reception one EXACTLY, except the
  // sentinel slots, the links and the sender. So every other "Tamara" (the
  // persona's name, the customer's words) is untouched.
  const { SITE_BRANDS } = await import("../../lib/site-email");
  const brands = SITE_BRANDS as Record<Site, string>;
  brands.vox = "\u27e6BRAND\u27e7";
  sentEmails.length = 0;
  await renderAll(e, "vox");
  brands.vox = "Vox Tamara";
  let slots = 0;
  for (let i = 0; i < 33; i++) {
    const got = JSON.stringify({ ...sentEmails[i], from: "-" });
    slots += got.split("\u27e6BRAND\u27e7").length - 1;
    // The trial warning (#1) and paused (#2) e-mails differ on vox by design
    // (VP 07/12): checkout always closed, the number released at the pause.
    if (i % 11 === 1 || i % 11 === 2) {
      assert.ok(!got.includes("Activer mon plan") && !got.includes("Activate my plan"), `vox #${i}: no Activate button`);
      assert.doesNotMatch(got, /conservé|is kept|kept for|נשמר למשך/, `vox #${i}: the number is never « kept » (warning and paused)`);
      continue;
    }
    // The vox account paths (lib/site-paths.ts) map back to reception's:
    // the vox locale is the account's when vox speaks it (fr, en), else fr.
    const locale = (["fr", "he", "en"] as const)[Math.floor(i / 11)];
    // The code e-mail (#0) has, on vox in fr and en, one line more (the way back to the code page) and a narrower code
    // box (25/12). Undone, exactly, here; the Hebrew one is reception's, like every other e-mail.
    const url = `https://vox.example.com/${locale === "en" ? "en" : "fr"}/verification`;
    const more = { fr: ["Vous avez fermé la page ?", "Saisissez le code ici"], en: ["Closed the page?", "Enter the code here"], he: ["", ""] }[locale];
    const ways = i % 11 === 0 && locale !== "he";
    const added = [`${more.join(" ")}\n${url}\n\n`, `\n      <p style="font-size:14px;line-height:1.6;margin:24px 0 0;color:#555;">${more[0]} <a href="${url}" style="color:#1a1a1a;">${more[1]}</a></p>`].map((x) => JSON.stringify(x).slice(1, -1));
    if (ways) for (const x of added) assert.equal(got.split(x).length, 2, `vox #${i}: the way back to the code page, once in the text and once in the HTML`);
    const back = (ways ? added.reduce((s, x) => s.replace(x, ""), got).replace("font-size:38px;letter-spacing:0.3em", "font-size:42px;letter-spacing:0.4em").replace("padding:20px 12px", "padding:20px 24px") : got)
      .replaceAll("\u27e6BRAND\u27e7", "Tamara")
      .replace(/vox\.example\.com\/(fr|en)\/compte\/facturation/g, (_m, l: string) => (i % 11 === 10 ? `aitamara.com/${locale}/dashboard/billing` : (void l, "aitamara.com/dashboard/billing")))
      .replace(/vox\.example\.com\/(fr|en)\/compte\/agents/g, "aitamara.com/dashboard");
    assert.ok(back === JSON.stringify({ ...(golden[i] as object), from: "-" }), `vox #${i}: only the brand slots, the links and the sender differ from reception`);
  }
  assert.ok(slots >= 33, `the brand slots are used (${slots})`);
  sentEmails.length = 0;
  sentEmails.push(...voxPayloads);
  assert.ok(vox.includes('href=\\"https://vox.example.com/fr/compte/facturation\\"'), "vox billing button (fr)");
  assert.ok(vox.includes('href=\\"https://vox.example.com/en/compte/facturation\\"'), "vox billing button (en)");
  assert.ok(vox.includes('href=\\"https://vox.example.com/fr/compte/agents\\"'), "vox account home button (fr)");
  assert.ok(vox.includes('href=\\"https://vox.example.com/en/compte/agents\\"'), "vox account home button (en)");
  assert.ok(!/\/(fr|he|en)?\/?dashboard/.test(vox.replace(/https:\/\/[a-z.]+\/api\/dashboard/g, "")), "vox: no /dashboard link at all");
  assert.ok(!vox.includes("vox.example.com/he/"), "vox: never a /he path (vox has no Hebrew)");
  assert.ok(vox.includes(">Vox Tamara</h1>"), "vox header brand");
  // Subjects carry the brand.
  const fr = sentEmails.slice(0, 11);
  assert.equal(fr[5].subject, "🔔 Test des notifications Vox Tamara", "notification test subject");
  assert.match(fr[1].subject, /^⏰ Votre essai Vox Tamara /, "trial warning subject");
  // The persona keeps its name on every site: the default persona and the
  // assistant are "Tamara", never "Vox Tamara".
  const welcome = fr[3];
  assert.ok(welcome.text.includes('s\'appelle "Tamara"'), "vox welcome: the default persona is still named Tamara");
  assert.ok(!welcome.text.includes('"Vox Tamara"'), "vox welcome: the persona's name is not rebranded");
  assert.ok(welcome.subject.startsWith("🎉 Votre assistante Tamara est en ligne"), "vox welcome subject: the assistant Tamara");
  assert.ok(welcome.text.endsWith("— L'équipe Vox Tamara"), "vox welcome signature: the product brand");
  const paused = fr[2];
  assert.equal(paused.subject, "Votre essai Vox Tamara est terminé : Tamara est en pause", "product brand + persona in one subject");
  // The customer's own words are never rebranded.
  const recap = fr[6];
  assert.ok(recap.text.includes("Tamara Cohen") && recap.text.includes("Reason: Tamara"), "the caller's words untouched");
  assert.ok(!recap.text.includes("Vox Tamara Cohen") && !recap.text.includes("Vox Tamara Salon"), "values never rebranded");
  // The renewal link: built by the runner's own helpers from the account's site.
  assert.ok(fr[10].text.includes("https://vox.example.com/fr/compte/facturation"), "vox renewal link");
  assert.ok(sentEmails[32].text.includes("https://vox.example.com/en/compte/facturation"), "vox renewal link (en)");
  assert.ok(sentEmails[21].text.includes("https://vox.example.com/fr/compte/facturation"), "vox renewal link (he account → fr)");
  assert.equal(alerts.length, 0, "vox with its sender: no alert");
  console.log("ok: vox account: vox links, \"Vox Tamara\", EMAIL_FROM_VOX; customer words untouched");

  // ── 4. Sender unset: refused, nothing sent, one alert per site per day ─
  for (const site of ["vox", "leads"] as const) {
    delete process.env.EMAIL_FROM_VOX;
    delete process.env.EMAIL_FROM_LEADS;
    process.env.EMAIL_FROM = "Tamara <noreply@example.test>"; // reception's sender IS set: never used
    sentEmails.length = 0;
    alerts.length = 0;
    lines.length = 0;
    await renderAll(e, site);
    assert.equal(sentEmails.length, 0, `${site}: nothing sent`);
    assert.equal(lines.length, 33, `${site}: one console line per refused e-mail`);
    for (const l of lines) {
      assert.match(l, new RegExp(`^\\[email\\] SITE4: [a-z_]+ e-mail refused for site ${site}: its sender is not configured$`));
      assert.ok(!l.includes("@"), "no address in the log line");
    }
    assert.equal(alerts.length, 33, `${site}: the alert is requested each time (alertAdmins deduplicates)`);
    for (const a of alerts) {
      assert.equal(a.key, `site4_email_sender_missing:${site}`, "one dedup key per site");
      assert.equal(a.dedupMs, 24 * 60 * 60 * 1000, "one alert per day");
      assert.ok(a.body.includes(site === "vox" ? "EMAIL_FROM_VOX" : "EMAIL_FROM_LEADS"), "the alert names the variable to set");
      assert.ok(!a.body.includes("@"), "no address in the alert");
    }
    console.log(`ok: ${site} with its sender unset: 33 refused, 0 sent, alert key per site, 24 h dedup`);
  }
  // The results callers see.
  const r = await e.sendWelcomeEmail("a@example.com", {
    phoneNumber: "+972500000000",
    planKey: "premium",
    features: { calendar: false } as never,
    locale: "fr",
    site: "vox",
  });
  assert.deepEqual(r, { ok: false, error: "site_sender_not_configured" });
  const t = await e.sendNotificationTestEmail("a@example.com", { locale: "fr", site: "vox" });
  assert.deepEqual(t, { ok: false, error: "sender_not_configured" }, "tenant-triggered: the existing refusal code");
  // A blank sender is unset.
  process.env.EMAIL_FROM_VOX = "   ";
  sentEmails.length = 0;
  await e.sendVerificationEmail("a@example.com", "1234", "fr", "vox");
  assert.equal(sentEmails.length, 0, "blank EMAIL_FROM_VOX: refused");
  // The alert path never throws into the caller.
  siteEmailDeps.alert = async () => {
    throw new Error("alerting down");
  };
  assert.deepEqual(await e.sendVerificationEmail("a@example.com", "1234", "fr", "vox"), { ok: false, error: "site_sender_not_configured" });
  console.log("ok: refusal results, blank sender, alert failure contained");

  console.log("ALL SITE4 EMAIL RENDER TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

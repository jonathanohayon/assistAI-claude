// VP 07/12, tonight's readiness: the two trial e-mails (sendTrialWarningEmail,
// sendTrialDeletedEmail), rendered by the REAL send functions with Resend
// faked in-process (nothing is sent), for vox / reception x checkout open /
// closed, in fr/en/he (VP 07/12, then the five open points: footers follow the
// closed rule, vox never says « conservé » in either e-mail, ONE « écrivez-nous »
// per e-mail):
//   - checkout CLOSED (vox always; reception / leads while PLAN_CHECKOUT is
//     unset / off / admin): the dashboard's sentence (DashboardBilling.
//     checkoutClosed) and NO « Activer mon plan → » button, no billing link;
//   - vox's warning never says the number is kept (« conservé »): « Vos
//     réglages restent ; le numéro de votre agent sera libéré à la pause. »;
//   - the paused e-mail's released line is the VP's sentence (B4);
//   - reception with checkout OPEN (PLAN_CHECKOUT=on) is BYTE-IDENTICAL to
//     main (fixtures/trial-emails-checkout-open-reception.json, recorded from
//     main with these exact inputs);
//   - B5: the reception dashboard's ended-trial banner reads trialReused for a
//     returning e-mail's account (lib/trial-history.ts trialReusedFrom), today's
//     line otherwise.
// Mock data only (owner@example.test, +972500000000).
// Run with: npx tsx scripts/tests/readiness-trial-emails.test.ts
import { sentEmails } from "./lib/email-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Site } from "../../lib/sites";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const FIXTURE = "scripts/tests/fixtures/trial-emails-checkout-open-reception.json";
const TO = "owner@example.test";
const PHONE = "+972500000000";
const LOCALES = ["fr", "en", "he"] as const;
type L = (typeof LOCALES)[number];
const messages = (l: L) => JSON.parse(read(`messages/${l}.json`));

// The VP's sentences (FR given; EN / HE written for review in the PR).
const WARN: Record<L, string> = {
  fr: "Vos réglages restent ; le numéro de votre agent sera libéré à la pause.",
  en: "Your settings stay; your agent's number will be released at the pause.",
  he: "ההגדרות שלכם נשארות; המספר של הסוכן שלכם ישוחרר עם ההשהיה.",
};
const RELEASED: Record<L, string> = {
  fr: "Le numéro de votre agent a été libéré à la fin de l'essai. Écrivez-nous pour poursuivre.",
  en: "Your agent's number was released at the end of the trial. Write to us to continue.",
  he: "המספר של הסוכן שלכם שוחרר בסוף תקופת הניסיון. כתבו לנו כדי להמשיך.",
};
const CLOSED: Record<L, string> = {
  fr: "Le paiement en ligne ouvre bientôt. Écrivez-nous pour activer votre offre.",
  en: "Online payment opens soon. Write to us to activate your plan.",
  he: "התשלום המקוון ייפתח בקרוב. כתבו לנו כדי להפעיל את התוכנית שלכם.",
};
const CLOSED_NO_CONTACT: Record<L, string> = {
  fr: "Le paiement en ligne ouvre bientôt.",
  en: "Online payment opens soon.",
  he: "התשלום המקוון ייפתח בקרוב.",
};
const MOCK_WA = "15550000000";
const REUSED: Record<L, string> = {
  fr: "Votre essai a déjà été utilisé avec cette adresse.",
  en: "Your trial has already been used with this address.",
  he: "תקופת הניסיון שלכם כבר נוצלה עם הכתובת הזו.",
};
// The number is KEPT N days: the reception wording vox must never carry.
const KEPT = /conservé|is kept|kept for|נשמר למשך/;
// « Écrivez-nous »: at most ONE per e-mail (VP 07/12), exactly one when closed.
const WRITE = /écrivez-nous|write to us|כתבו לנו/gi;
const FACT: Record<L, string> = {
  fr: "Le numéro de votre agent a été libéré à la fin de l'essai.",
  en: "Your agent's number was released at the end of the trial.",
  he: "המספר של הסוכן שלכם שוחרר בסוף תקופת הניסיון.",
};
// The footers that promise a self-serve reactivation (open checkout only).
const REACTIVATE: Record<L, RegExp> = {
  fr: /Vous pouvez (aussi réactiver|la réactiver)/,
  en: /You can (also reactivate|reactivate her)/,
  he: /אפשר (גם להפעיל|להפעיל אותה מחדש)/,
};

let failures = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}

async function main() {
  delete process.env.SITE_HOSTS;
  delete process.env.APP_URL;
  process.env.EMAIL_FROM_VOX = "Vox Tamara <noreply@vox.example.com>";
  const e = await import("../../lib/email");

  const render = async (site: Site, locale: L, phoneNumber: string | null, numberReleasedAtPause?: boolean) => {
    sentEmails.length = 0;
    const w = await e.sendTrialWarningEmail(TO, { phoneNumber, minutesLeft: 2880, locale, warningDays: 2, site });
    const p = await e.sendTrialDeletedEmail(TO, { phoneNumber, locale, site, numberReleasedAtPause });
    assert.ok(w.ok && p.ok, "both sent to the fake client");
    assert.equal(sentEmails.length, 2);
    const [warning, paused] = sentEmails;
    return { warning, paused };
  };

  await test("the copy: the VP's sentences, in the three locales", () => {
    for (const l of LOCALES) {
      const m = messages(l);
      assert.equal(m.Email.trialWarning.numberReleasedWarning, WARN[l], `${l} B1`);
      assert.equal(m.Email.trialDeleted.numberReleasedLine, RELEASED[l], `${l} B4`);
      assert.equal(m.DashboardBilling.checkoutClosed, CLOSED[l], `${l} B2/B3: the dashboard's sentence`);
      assert.equal(m.Dashboard.trialReused, REUSED[l], `${l} B5`);
    }
  });

  await test("trialEmailCheckoutOpen: vox always closed; reception / leads follow PLAN_CHECKOUT (a trial account is never admin)", () => {
    for (const v of [undefined, "", "off", "admin", "yes"]) {
      for (const site of ["vox", "reception", "leads"] as const) assert.equal(e.trialEmailCheckoutOpen(site, { PLAN_CHECKOUT: v }), false, `${site} ${v}`);
    }
    assert.equal(e.trialEmailCheckoutOpen("vox", { PLAN_CHECKOUT: "on" }), false, "vox: on → still closed");
    assert.equal(e.trialEmailCheckoutOpen("reception", { PLAN_CHECKOUT: "on" }), true);
    assert.equal(e.trialEmailCheckoutOpen("reception", { PLAN_CHECKOUT: " ON " }), true);
    assert.equal(e.trialEmailCheckoutOpen("leads", { PLAN_CHECKOUT: "on" }), true);
  });

  // T1 (VP 07/12): the ONE support line is the WhatsApp link of
  // lib/support-contact.ts; SUPPORT_WHATSAPP unset → no link and the
  // « écrivez-nous » clause dropped. A mock number (fictional +1 555 range).
  const { supportContact } = await import("../../lib/support-contact");
  for (const contactSet of [true, false]) {
    for (const checkout of ["closed", "open"] as const) {
      for (const site of ["vox", "reception"] as const) {
        const closed = checkout === "closed" || site === "vox";
        await test(`${site}, checkout ${checkout}, SUPPORT_WHATSAPP ${contactSet ? "set" : "unset"}`, async () => {
          if (checkout === "open") process.env.PLAN_CHECKOUT = "on";
          else delete process.env.PLAN_CHECKOUT;
          if (contactSet) process.env.SUPPORT_WHATSAPP = MOCK_WA;
          else delete process.env.SUPPORT_WHATSAPP;
          for (const l of LOCALES) {
            const cta = messages(l).Email.trialWarning.ctaButton as string;
            const c = supportContact(site, l);
            assert.equal(c !== null, contactSet, `${l}: the helper answers`);
            for (const phone of [PHONE, null]) {
              for (const released of [false, true]) {
                const { warning, paused } = await render(site, l, phone, released);
                for (const [name, mail] of [["warning", warning], ["paused", paused]] as const) {
                  const tag = `${l} ${name} phone=${!!phone} released=${released}`;
                  const body = `${mail.text}\n${mail.html}`;
                  const writes = (s: string) => s.match(WRITE)?.length ?? 0;
                  // Where the e-mail says « écrivez-nous »: the closed sentence, or (open) B4's released line.
                  const writesToUs = contactSet && (closed || (name === "paused" && released));
                  assert.equal(writes(mail.text), writesToUs ? 1 : 0, `${tag} text: ${writesToUs ? "exactly one" : "no"} « écrivez-nous »`);
                  assert.equal(writes(mail.html), writesToUs ? 1 : 0, `${tag} html: ${writesToUs ? "exactly one" : "no"} « écrivez-nous »`);
                  // The ONE support line goes with it, built by the helper only.
                  if (writesToUs && c) {
                    assert.equal(mail.html.split(`href="${c.whatsappUrl}"`).length - 1, 1, `${tag}: one WhatsApp link (html)`);
                    assert.ok(mail.html.includes(`>${c.label}</a>`), `${tag}: the helper's label`);
                    assert.equal(mail.text.split(c.whatsappUrl).length - 1, 1, `${tag}: one WhatsApp link (text)`);
                    assert.ok(mail.text.includes(`${c.label}\n${c.whatsappUrl}\n`), `${tag}: label + link (text)`);
                    assert.ok(decodeURIComponent(c.whatsappUrl).includes(site === "vox" ? "Vox Tamara" : "Tamara"), `${tag}: the site's product in the greeting`);
                  } else {
                    assert.doesNotMatch(body, /wa\.me/, `${tag}: no WhatsApp link`);
                  }
                  if (closed) {
                    assert.ok(!body.includes(cta) && !body.includes("Activer mon plan"), `${tag}: no « ${cta} »`);
                    assert.ok(!/compte\/facturation|dashboard\/billing/.test(body), `${tag}: no billing link`);
                    const sentence = contactSet ? CLOSED[l] : CLOSED_NO_CONTACT[l];
                    assert.ok(mail.text.includes(sentence) && mail.html.includes(sentence), `${tag}: the dashboard's sentence (text + html)`);
                    if (!contactSet) assert.ok(!body.includes(CLOSED[l]), `${tag}: no contact-less « écrivez-nous »`);
                    assert.doesNotMatch(body, REACTIVATE[l], `${tag}: no « réactiver à tout moment » footer`);
                  } else {
                    assert.ok(mail.html.includes(cta) && mail.html.includes('href="https://aitamara.com/dashboard/billing"'), `${tag}: the button`);
                    assert.ok(!body.includes(CLOSED_NO_CONTACT[l]), `${tag}: no closed sentence`);
                    assert.match(body, REACTIVATE[l], `${tag}: today's footer`);
                  }
                  // B4: the full sentence (with « écrivez-nous ») only open + a contact; else its fact alone.
                  if (name === "paused" && released) {
                    assert.ok(mail.text.includes(FACT[l]) && mail.html.includes(FACT[l]), `${tag}: B4's fact`);
                    assert.equal(body.includes(RELEASED[l]), !closed && contactSet, `${tag}: B4's full sentence only open + contact`);
                  }
                  if (name === "paused" && !released) assert.ok(!body.includes(FACT[l]), `${tag}: B4 only when released`);
                  if (site === "vox") assert.doesNotMatch(body, KEPT, `${tag}: vox never says the number is kept`);
                }
                if (site === "vox") {
                  assert.ok(warning.text.includes(`  • ${WARN[l]}\n`), `${l} vox warning text: B1`);
                  assert.ok(warning.html.includes(`\n        ${WARN[l]}\n      </div>`), `${l} vox warning html: B1 in the box`);
                } else {
                  assert.match(`${warning.text}\n${warning.html}`, KEPT, `${l} reception warning: the number is still kept`);
                  assert.ok(!warning.text.includes(WARN[l]) && !warning.html.includes(WARN[l]), `${l} reception warning: no B1`);
                }
              }
            }
          }
        });
      }
    }
  }
  delete process.env.SUPPORT_WHATSAPP;

  for (const contactSet of [false, true]) await test(`reception, checkout open, SUPPORT_WHATSAPP ${contactSet ? "set" : "unset"}: byte-identical to main (the fixture)`, async () => {
    process.env.PLAN_CHECKOUT = "on";
    if (contactSet) process.env.SUPPORT_WHATSAPP = MOCK_WA;
    else delete process.env.SUPPORT_WHATSAPP;
    const golden = JSON.parse(read(FIXTURE)) as unknown[];
    assert.equal(golden.length, 24, "the fixture holds 24 payloads");
    sentEmails.length = 0;
    // The fixture's exact inputs (recorded from main).
    for (const locale of LOCALES) for (const phoneNumber of [PHONE, null]) {
      for (const warningDays of [2, 0]) await e.sendTrialWarningEmail(TO, { phoneNumber, minutesLeft: 2880, locale, warningDays, site: "reception" });
      await e.sendTrialDeletedEmail(TO, { phoneNumber, locale, site: "reception" });
      await e.sendTrialDeletedEmail(TO, { phoneNumber, locale, site: "reception", numberReleasedAtPause: false });
    }
    assert.equal(sentEmails.length, 24);
    for (let i = 0; i < 24; i++) assert.ok(JSON.stringify(sentEmails[i]) === JSON.stringify(golden[i]), `payload #${i} unchanged`);
    delete process.env.SUPPORT_WHATSAPP;
  });

  await test("B5: the reception banner reads trialReused for a returning e-mail's account, today's line otherwise", async () => {
    const { trialReusedFrom } = await import("../../lib/trial-history");
    const now = new Date("2026-12-07T10:00:00Z");
    const reused = { subscriptionStatus: "trial_paused", trialReusedAt: now, trialRestartedAt: null };
    const normal = { subscriptionStatus: "trial_paused", trialReusedAt: null, trialRestartedAt: null };
    const granted = { subscriptionStatus: "trialing", trialReusedAt: now, trialRestartedAt: new Date("2026-12-08T10:00:00Z") };
    assert.equal(trialReusedFrom(reused), true, "a returning e-mail's account");
    assert.equal(trialReusedFrom(normal), false, "a normal ended trial");
    assert.equal(trialReusedFrom(granted), false, "an admin fresh trial since");
    const layout = read("app/[locale]/dashboard/layout.tsx");
    // The flag on the SAME users read (select() of the whole row: trialReusedAt included), no extra query.
    // VP 17/12: a DEFERRED account (trial_deferred_at) is never « already used ».
    assert.match(layout, /const trialDeferred = me \? trialDeferredFrom\(me\) : null;/);
    assert.match(layout, /const trialReusedBanner = !!me && trialDeferred === null && trialReusedFrom\(me\);/);
    assert.equal((layout.match(/\.from\(users\)/g) ?? []).length, 1, "one users read");
    assert.match(layout, /trialReusedBanner\s*\?\s*t\("trialReused"\)\s*:\s*t\(planCheckoutOpen \? "trialExpired" : supportUrl \? "trialExpiredClosed" : "trialExpiredClosedNoContact", TRIAL_END_COPY_VALUES\)/);
    // The banner's line for each case, from the real messages.
    const { createTranslator } = await import("next-intl");
    const { TRIAL_END_COPY_VALUES } = await import("../../lib/trial-copy");
    for (const l of LOCALES) {
      const t = createTranslator({ locale: l, messages: messages(l), namespace: "Dashboard" }) as unknown as (k: string, v?: Record<string, unknown>) => string;
      const line = (row: typeof reused | typeof normal, open: boolean) => (trialReusedFrom(row) ? t("trialReused") : t(open ? "trialExpired" : "trialExpiredClosed", TRIAL_END_COPY_VALUES));
      assert.notEqual(t("trialExpiredClosedNoContact", TRIAL_END_COPY_VALUES), REUSED[l]);
      for (const open of [true, false]) {
        assert.equal(line(reused, open), REUSED[l], `${l} reused (checkout ${open ? "open" : "closed"})`);
        assert.equal(line(normal, open), t(open ? "trialExpired" : "trialExpiredClosed", TRIAL_END_COPY_VALUES), `${l} normal: today's line`);
        assert.notEqual(line(normal, open), REUSED[l]);
      }
    }
  });

  if (failures) {
    console.error(`readiness-trial-emails: ${failures} failed`);
    process.exit(1);
  }
  console.log("readiness-trial-emails: all passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

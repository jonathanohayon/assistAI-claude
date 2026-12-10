// `hasOwnerChannel` (lib/owner-channel.ts), the inbound payload's flag: true
// ⇔ at least one owner recap WOULD be attempted. It is computed from the
// SAME gates the two send paths call (lib/owner-recap-gates.ts):
//   WhatsApp: owner number AND the plan's whatsapp_recap feature on;
//   email: switched on AND an address AND whatsapp_recap on AND the site's
//   e-mail sender configured.
// The email side is checked against the REAL send path
// (sendOwnerRecapEmailBestEffort, sender injected: nothing leaves).
// Computing it fails open to false (a throw → false).
// Mock data only (+1555, example.com).
// Run with:  npx tsx scripts/tests/owner-channel.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { hasOwnerChannel, hasOwnerChannelSafely } from "../../lib/owner-channel";
import { accountEmailSenderConfigured } from "../../lib/email-sender";
import { ownerWhatsAppRecapOn } from "../../lib/owner-recap-gates";
import type { Site } from "../../lib/sites";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

async function main() {
  delete process.env.RESEND_API_KEY;
  const { ownerRecapEmailDeps, sendOwnerRecapEmailBestEffort } = await import("../../lib/owner-recap-email-send");
  let sends = 0;
  ownerRecapEmailDeps.send = async () => {
    sends++;
    return { ok: true, id: "mock-email" };
  };
  ownerRecapEmailDeps.log = async () => {};
  ownerRecapEmailDeps.recentSent = async () => false;

  // ── 1. The matrix: flag ⇔ a recap would be attempted ──────────────────
  const SITES: Site[] = ["reception", "vox", "leads"];
  const ENVS: Array<Record<string, string | undefined>> = [
    {},
    { EMAIL_FROM: "Demo <noreply@example.com>" },
    { EMAIL_FROM_VOX: "Vox <noreply@example.com>" },
    { EMAIL_FROM_LEADS: "Leads <noreply@example.com>" },
    { EMAIL_FROM: "  " },
    { EMAIL_FROM: "a@example.com", EMAIL_FROM_VOX: "b@example.com", EMAIL_FROM_LEADS: "c@example.com" },
  ];
  let cases = 0;
  let trues = 0;
  for (const ownerWhatsapp of ["+15550002222", "", "   "]) {
    for (const features of [{ whatsapp_recap: true }, { whatsapp_recap: false }, {}]) {
      for (const ownerRecapEmailEnabled of [true, false]) {
        for (const ownerRecapEmail of ["owner@example.com", ""]) {
          for (const site of SITES) {
            for (const env of ENVS) {
              const cfg = { ownerWhatsapp, ownerRecapEmail, ownerRecapEmailEnabled };
              const flag = hasOwnerChannel(cfg, features, site, env);
              // WhatsApp: the very predicate the call-end route gates on.
              const waAttempted = ownerWhatsAppRecapOn(cfg, features);
              // Email: the real send path, its sender check reading this env.
              ownerRecapEmailDeps.senderConfigured = (s) => accountEmailSenderConfigured(s, env);
              const before = sends;
              await sendOwnerRecapEmailBestEffort({
                userId: "00000000-0000-4000-8000-0000000000a1",
                callId: "10000000-0000-4000-8000-000000000001",
                cfg: { ...cfg, primaryLanguage: "en", business: {} },
                forOwner: "Name: Dana",
                fromNumber: "+15550100001",
                recapFeatureOn: features.whatsapp_recap !== false,
                transcriptEntries: 4,
                site,
              });
              const emailAttempted = sends > before;
              const label = JSON.stringify({ cfg, features, site, env });
              assert.equal(flag, waAttempted || emailAttempted, `flag ⇔ a recap is attempted: ${label}`);
              assert.equal(hasOwnerChannelSafely(cfg, features, site, env), flag, `the wrapper agrees: ${label}`);
              cases++;
              if (flag) trues++;
            }
          }
        }
      }
    }
  }
  assert.ok(trues > 0 && trues < cases, "the matrix covers both outcomes");

  // ── 2. Named cases (readable) ─────────────────────────────────────────
  const R: Site = "reception";
  const SENDER = { EMAIL_FROM: "Demo <noreply@example.com>" };
  const none = { ownerWhatsapp: "", ownerRecapEmail: "", ownerRecapEmailEnabled: false };
  const email = { ...none, ownerRecapEmail: "owner@example.com", ownerRecapEmailEnabled: true };
  assert.equal(hasOwnerChannel({ ...none, ownerWhatsapp: "+15550002222" }, { whatsapp_recap: true }, R, {}), true, "WhatsApp + feature");
  assert.equal(hasOwnerChannel({ ...none, ownerWhatsapp: "+15550002222" }, { whatsapp_recap: false }, R, SENDER), false, "feature off");
  assert.equal(hasOwnerChannel(email, { whatsapp_recap: true }, R, SENDER), true, "email + feature + sender");
  assert.equal(hasOwnerChannel(email, { whatsapp_recap: false }, R, SENDER), false, "email needs the feature (the send path does)");
  assert.equal(hasOwnerChannel(email, { whatsapp_recap: true }, R, {}), false, "email without a sender is never sent");
  assert.equal(hasOwnerChannel(email, { whatsapp_recap: true }, "vox", SENDER), false, "vox never uses reception's sender");
  assert.equal(hasOwnerChannel(email, { whatsapp_recap: true }, "vox", { EMAIL_FROM_VOX: "v@example.com" }), true);
  assert.equal(hasOwnerChannel(none, { whatsapp_recap: true }, R, SENDER), false, "no channel at all");
  assert.equal(hasOwnerChannel({}, {}, R, SENDER), false, "fields absent");

  // ── 3. Fail-open: any throw while computing → false, never a throw ────
  const throwing = new Proxy({}, { get() { throw new Error("injected"); } });
  assert.throws(() => hasOwnerChannel(throwing, { whatsapp_recap: true }, R, SENDER), /injected/, "the raw function does throw");
  assert.equal(hasOwnerChannelSafely(throwing, { whatsapp_recap: true }, R, SENDER), false, "the wrapper turns it into false");
  assert.equal(hasOwnerChannelSafely({ ...none, ownerWhatsapp: "+15550002222" }, throwing, R, SENDER), false);
  assert.equal(hasOwnerChannelSafely(email, { whatsapp_recap: true }, R, throwing), false, "a throwing env → false");
  assert.equal(hasOwnerChannelSafely(null as never, { whatsapp_recap: true }, R, SENDER), false, "a null config → false");

  // ── 4. The send paths and the payload call the same gates ─────────────
  // The route's owner recap runs lib/owner-recap/run.ts, which picks WhatsApp
  // from ownerRecapChannels; the e-mail sender takes its gate from the same.
  assert.match(read("app/api/calls/end/route.ts"), /runOwnerRecap\(/);
  assert.match(read("lib/owner-recap/run.ts"), /const channels = ownerRecapChannels\(cfg, input\.features, \(\) => deps\.senderConfigured\(input\.site\)\);/);
  assert.match(read("lib/owner-recap-email-send.ts"), /ownerRecapChannels\(input\.cfg, \{ whatsapp_recap: input\.recapFeatureOn \}, \(\) =>\s*ownerRecapEmailDeps\.senderConfigured\(input\.site\),\s*\)\.email/);
  assert.match(read("lib/agent/session-config/inbound.ts"), /hasOwnerChannel: hasOwnerChannelSafely\(tenant\.config, planFeatures, accountSite\(tenant\.user\.site\)\),/);

  console.log(`owner-channel: all assertions passed (${cases} matrix cases, ${trues} true)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

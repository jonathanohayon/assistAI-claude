// The relay refusal's alert through the REAL proxy.ts and the REAL
// alertAdmins + alert ledger: two refused requests the same day → exactly
// ONE alert (the ledger, not only the in-process throttle), the next day →
// one more; the message carries no header value, no secret, no IP. Needs a
// THROWAWAY Postgres, so a plain `npm test` skips it. Run with:
//   bash scripts/relay-refusal-db.sh
// Only a 127.0.0.1/localhost URL is accepted and DATABASE_URL is never read.
// Email/WhatsApp senders are injected mocks: nothing is ever sent.
// Mock hosts and secrets only (example.com).

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const url = process.env.RELAY_REFUSAL_TEST_DATABASE_URL;
if (!url) {
  console.log("skip: relay-refusal-db (no RELAY_REFUSAL_TEST_DATABASE_URL, see scripts/relay-refusal-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing to run against non-local database host ${host}`);
process.env.DATABASE_URL = url;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "relay421-db-mock-proxy-secret";
const WRONG = "relay421-db-mock-wrong-secret";
const VOX = "vox.aitamara.example.com";
const CLIENT_IP = "203.0.113.66";

async function main() {
  const { NextRequest } = await import("next/server");
  const proxy = (await import("../../proxy")).default;
  const { RELAY_REFUSED_ALERT_KEY, sendRelayRefusedAlert, setRelayRefusedAlertForTests } = await import("../../lib/relay-refusal");
  const { LEDGER_SETTING } = await import("../../lib/alert-ledger");
  const { getSetting } = await import("../../lib/settings");

  process.env.SITE_HOSTS = HOSTS;
  process.env.SITE_PROXY_SECRET = SECRET;

  const sent: { to: string; subject: string; body: string }[] = [];
  const whatsapp: string[] = [];
  // 10:00 Israel: outside the warning's quiet hours.
  let now = Date.parse("2026-12-03T10:00:00+02:00");
  const deps = {
    emailRecipients: async () => ["admin@example.test"],
    whatsappRecipients: async () => ["+15550000000"],
    sendEmail: async (to: string, msg: { subject: string; body: string }) => (sent.push({ to, ...msg }), { ok: true }),
    sendWhatsApp: async (_to: string, text: string) => (whatsapp.push(text), true),
    now: () => now,
  };
  let pending: Promise<unknown> = Promise.resolve();
  // Each call resets the in-process throttle, so only the ledger can dedup.
  const arm = () => setRelayRefusedAlertForTests(() => (pending = sendRelayRefusedAlert(deps)));

  const refused = async (extra: Record<string, string>) => {
    arm();
    const res = await proxy(
      new NextRequest("http://localhost:8080/fr", {
        headers: { host: "aitamara.example.com", "accept-language": "en", "x-real-ip": CLIENT_IP, "x-tamara-client-ip": CLIENT_IP, ...extra },
      }),
    );
    assert.equal(res.status, 421, "refused");
    assert.equal(await res.text(), "", "no reception HTML");
    await new Promise((r) => setImmediate(r));
    await pending;
  };

  await refused({ "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": WRONG });
  await refused({ "x-tamara-site-host": VOX });
  now += 60 * 60 * 1000;
  await refused({ "x-tamara-site-proxy-secret": SECRET });
  assert.equal(sent.length, 1, "three refusals the same day → exactly one alert email");
  assert.equal(whatsapp.length, 1, "and one WhatsApp");
  const ledger = JSON.parse((await getSetting(LEDGER_SETTING)) ?? "{}") as Record<string, number>;
  assert.ok(typeof ledger[RELAY_REFUSED_ALERT_KEY] === "number", "recorded in the ledger under relay_secret_invalid");
  console.log("ok: three refused requests the same day → exactly one alert (the ledger dedups)");

  const text = JSON.stringify({ sent, whatsapp }).toLowerCase();
  for (const leak of [SECRET, WRONG, VOX, "aitamara.example.com", CLIENT_IP, "x-tamara", "x-real-ip"]) {
    assert.ok(!text.includes(leak.toLowerCase()), `the alert never names ${leak}`);
  }
  console.log("ok: the alert carries no header value, no secret, no host, no IP");

  now += 25 * 60 * 60 * 1000;
  await refused({ "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": WRONG });
  assert.equal(sent.length, 2, "the next day → one more");
  console.log("ok: the next day → one more alert");

  // Quiet hours (02:00 Israel, two days later): a warning is not sent nor recorded.
  now = Date.parse("2026-12-06T02:00:00+02:00");
  await refused({ "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": WRONG });
  assert.equal(sent.length, 2, "quiet hours: no warning");

  console.log("relay-refusal-db: ok");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

// SITE4: the pure pieces of per-site links, senders and brand.
//   - lib/site-url.ts: siteBaseUrl / siteAppUrl / accountSite, today's base
//     with SITE_HOSTS unset (exact strings pinned), the site origin when set;
//   - the builders on top of it: usageBillingUrl, publicAppOrigin (renewal);
//   - lib/email-sender.ts siteEmailSender: EMAIL_FROM_VOX / _LEADS only;
//   - lib/site-email.ts: the brand values (the explicit {brand} placeholder
//     of the messages; the persona's name never changes), and senderForSite
//     (reception unchanged; vox / leads unset → refused + alert, never
//     reception's sender).
//   - the Google Calendar OAuth start: a vox / leads account is refused
//     (403 calendar_not_available) before any redirect to Google.
// Env and effects injected. Mock data only (example.com).
// Run with: npx tsx scripts/tests/site4-site-url.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextResponse } from "next/server";

import { siteEmailSender } from "../../lib/email-sender";
import { calendarAvailableForSite, handleGoogleOAuthStart, type GoogleStartDeps } from "../../lib/google-oauth-start";
import { publicAppOrigin } from "../../lib/renewal-reminder";
import { alertSignupSenderMissing, brandValues, senderForSite, siteBrand, siteEmailDeps, SITE_BRANDS } from "../../lib/site-email";
import { accountSite, RECEPTION_PUBLIC_ORIGIN, siteAppUrl, siteBaseUrl, siteHost } from "../../lib/site-url";
import type { Site } from "../../lib/sites";
import { usageBillingUrl } from "../../lib/usage-warnings";

const HOSTS = "reception=app.example.com,www.app.example.com;leads=leads.example.com;vox=vox.example.com";
const ON = { SITE_HOSTS: HOSTS };
const SITES: Site[] = ["reception", "leads", "vox"];

async function main() {
  // ── siteBaseUrl / siteAppUrl ───────────────────────────────────────────
  assert.equal(RECEPTION_PUBLIC_ORIGIN, "https://aitamara.com");
  for (const site of SITES) {
    assert.equal(siteBaseUrl(site, {}), "https://aitamara.com", `${site}, SITE_HOSTS unset: today's base`);
    assert.equal(siteAppUrl(site, {}), undefined, `${site}, unset + APP_URL unset: undefined, as before`);
    assert.equal(siteAppUrl(site, { APP_URL: "https://x.example.com/" }), "https://x.example.com/", "the RAW APP_URL");
    assert.equal(siteBaseUrl(site, { SITE_HOSTS: "garbage" }), "https://aitamara.com", "invalid SITE_HOSTS = unset");
  }
  assert.equal(siteBaseUrl("reception", ON), "https://app.example.com", "the first host");
  assert.equal(siteBaseUrl("vox", ON), "https://vox.example.com");
  assert.equal(siteBaseUrl("leads", ON), "https://leads.example.com");
  assert.equal(siteAppUrl("vox", { ...ON, APP_URL: "https://x.example.com" }), "https://vox.example.com", "site origin over APP_URL");
  // A site absent from an active SITE_HOSTS: today's base.
  assert.equal(siteBaseUrl("vox", { SITE_HOSTS: "reception=app.example.com" }), "https://aitamara.com");
  assert.equal(accountSite("vox"), "vox");
  assert.equal(accountSite("leads"), "leads");
  for (const raw of ["reception", null, undefined, "", "VOX", "admin"]) assert.equal(accountSite(raw), "reception", `${raw} → reception`);
  {
    const env = { SITE_HOSTS: "reception=app.example.com,www.app.example.com;leads=leads.example.com" };
    assert.deepEqual([siteHost("reception", env), siteHost("leads", env), siteHost("vox", env)], ["app.example.com", "leads.example.com", null]);
    assert.equal(siteHost("leads", {}), null, "no configured address: none, never reception's");
    assert.equal(siteHost("leads", { SITE_HOSTS: "reception=app.example.com;leads=1.2.3.4.5" }), "1.2.3.4.5", "a name the URL parser refuses: as configured, never an error");
  }
  console.log("ok: siteBaseUrl / siteAppUrl / accountSite");

  // ── Builders ───────────────────────────────────────────────────────────
  const saved = process.env.SITE_HOSTS;
  delete process.env.SITE_HOSTS;
  assert.equal(usageBillingUrl("reception"), "https://aitamara.com/dashboard/billing", "usage warning: today's URL");
  assert.equal(usageBillingUrl("reception", "he"), "https://aitamara.com/dashboard/billing", "usage warning: reception's path takes no locale");
  assert.equal(usageBillingUrl("leads", "en"), "https://aitamara.com/dashboard/billing", "unset: leads on today's base and path");
  process.env.SITE_HOSTS = HOSTS;
  assert.equal(usageBillingUrl("vox", "en"), "https://vox.example.com/en/compte/facturation", "vox: its own billing page");
  assert.equal(usageBillingUrl("vox", "he"), "https://vox.example.com/fr/compte/facturation", "vox: a locale vox lacks → fr");
  if (saved === undefined) delete process.env.SITE_HOSTS;
  else process.env.SITE_HOSTS = saved;
  assert.equal(publicAppOrigin("reception", {}), "https://aitamara.com", "renewal: today's fallback");
  assert.equal(publicAppOrigin("reception", { APP_URL: " https://app.example.com/ " }), "https://app.example.com", "renewal: APP_URL trimmed, as before");
  assert.equal(publicAppOrigin("vox", { ...ON, APP_URL: "https://x.example.com" }), "https://vox.example.com");
  console.log("ok: usage-warning billing URL, renewal origin");

  // ── Senders ────────────────────────────────────────────────────────────
  assert.equal(siteEmailSender("vox", {}), null);
  assert.equal(siteEmailSender("vox", { EMAIL_FROM: "Tamara <a@example.com>" }), null, "never EMAIL_FROM");
  assert.equal(siteEmailSender("vox", { EMAIL_FROM_VOX: "  " }), null, "blank");
  assert.equal(siteEmailSender("vox", { EMAIL_FROM_VOX: " Vox <v@example.com> " }), "Vox <v@example.com>");
  assert.equal(siteEmailSender("leads", { EMAIL_FROM_VOX: "Vox <v@example.com>" }), null, "leads never reads vox's");
  assert.equal(siteEmailSender("leads", { EMAIL_FROM_LEADS: "Leads <l@example.com>" }), "Leads <l@example.com>");

  const alerts: { key: string; subject: string; dedupMs: number; body: string }[] = [];
  const logs: string[] = [];
  siteEmailDeps.alert = async (a) => alerts.push(a);
  siteEmailDeps.log = (l) => logs.push(l);
  let receptionCalls = 0;
  const reception = () => {
    receptionCalls++;
    return "Tamara <r@example.com>";
  };
  const ENV = { EMAIL_FROM: "Tamara <r@example.com>" };
  assert.equal(await senderForSite("reception", reception, "welcome", ENV), "Tamara <r@example.com>");
  assert.equal(await senderForSite("reception", () => null, "welcome", ENV), null, "reception: its own null, unchanged");
  assert.equal(receptionCalls, 1);
  assert.equal(alerts.length + logs.length, 0, "reception never alerts");
  assert.equal(await senderForSite("vox", reception, "welcome", { ...ENV, EMAIL_FROM_VOX: "Vox <v@example.com>" }), "Vox <v@example.com>");
  assert.equal(receptionCalls, 1, "vox never asks for reception's sender");
  assert.equal(await senderForSite("vox", reception, "welcome", ENV), null, "vox unset: refused");
  assert.equal(await senderForSite("leads", reception, "trial_warning", ENV), null, "leads unset: refused");
  assert.equal(receptionCalls, 1, "a refusal never falls back to reception's sender");
  assert.deepEqual(logs, [
    "[email] SITE4: welcome e-mail refused for site vox: its sender is not configured",
    "[email] SITE4: trial_warning e-mail refused for site leads: its sender is not configured",
  ]);
  assert.deepEqual(
    alerts.map((a) => [a.key, a.dedupMs]),
    [
      ["site4_email_sender_missing:vox", 86_400_000],
      ["site4_email_sender_missing:leads", 86_400_000],
    ],
  );
  assert.ok(alerts[0].body.includes("EMAIL_FROM_VOX") && alerts[1].body.includes("EMAIL_FROM_LEADS"));
  // An admin alert names its site whatever the customers read: no two alike.
  for (const site of ["vox", "leads"] as const) await alertSignupSenderMissing(site, "sign-up");
  assert.deepEqual(alerts.map((a) => a.subject), [
    "Vox Tamara e-mails refused: no sender configured",
    "Leads Tamara e-mails refused: no sender configured",
    "Vox Tamara sign-ups refused: no sender configured",
    "Leads Tamara sign-ups refused: no sender configured",
  ]);
  console.log("ok: senders per site; unset = refused + one alert key per site, never reception's sender");

  // ── Brand ──────────────────────────────────────────────────────────────
  assert.deepEqual(SITE_BRANDS, { reception: "Tamara", vox: "Vox Tamara", leads: "Tamara" });
  assert.equal(siteBrand("vox"), "Vox Tamara");
  assert.deepEqual(brandValues("reception"), { brand: "Tamara" });
  assert.deepEqual(brandValues("vox"), { brand: "Vox Tamara" });
  assert.deepEqual(brandValues("leads"), { brand: "Tamara" });
  // The brand is an explicit {brand} placeholder in messages/*.json, never a
  // text replace (the persona's name "Tamara" must never change).
  const siteEmailSrc = readFileSync(new URL("../../lib/site-email.ts", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert.doesNotMatch(siteEmailSrc, /\.replace(All)?\(/, "lib/site-email.ts: no text replace");
  for (const loc of ["fr", "he", "en"]) {
    const m = JSON.parse(readFileSync(new URL(`../../messages/${loc}.json`, import.meta.url), "utf8")) as { Email: Record<string, Record<string, string>> };
    assert.ok(m.Email.welcome.signature.includes("{brand}"), `${loc}: the signature is the product brand`);
    assert.ok(m.Email.welcome.recoPersonaBody.includes("Tamara") && !m.Email.welcome.recoPersonaBody.includes("{brand}"), `${loc}: the persona keeps its name`);
    assert.ok(!m.Email.welcome.subject.includes("{brand}"), `${loc}: "your assistant Tamara" is the persona`);
    assert.ok(m.Email.trialDeleted.subject.includes("{brand}") && m.Email.trialDeleted.subject.includes("Tamara"), `${loc}: trial = brand, paused agent = persona`);
  }
  console.log("ok: brand per site through {brand}; the persona keeps its name");

  // ── Google Calendar OAuth: reception only ──────────────────────────────
  assert.equal(calendarAvailableForSite("reception"), true);
  assert.equal(calendarAvailableForSite("vox"), false);
  assert.equal(calendarAvailableForSite("leads"), false);
  const world = (site: Site | null) => {
    const states: string[] = [];
    const deps: GoogleStartDeps = {
      session: async () => ({ ok: true, userId: "00000000-0000-4000-8000-0000000000a1" }),
      siteOf: async () => site,
      authUrl: (state) => {
        states.push(state);
        return `https://accounts.google.example.com/o/oauth2/auth?state=${state}`;
      },
      nonce: () => "abcd",
    };
    return { deps, states };
  };
  for (const site of ["vox", "leads", null] as const) {
    const w = world(site);
    const r = await handleGoogleOAuthStart("/dashboard", w.deps);
    assert.equal(r.status, 403, `${site}: refused`);
    assert.deepEqual(await r.json(), { error: "calendar_not_available" });
    assert.equal(w.states.length, 0, `${site}: no Google URL built, no redirect`);
    assert.equal(r.headers.get("location"), null);
  }
  const rec = world("reception");
  const ok = await handleGoogleOAuthStart("/dashboard/crm", rec.deps);
  assert.equal(ok.status, 307, "reception: redirected to Google");
  const state = JSON.parse(Buffer.from(rec.states[0], "base64url").toString());
  assert.deepEqual(state, { uid: "00000000-0000-4000-8000-0000000000a1", n: "abcd", rt: "/dashboard/crm" }, "today's state");
  assert.ok(ok.headers.get("location")?.startsWith("https://accounts.google.example.com/"));
  for (const bad of ["//evil.example.com", "/\\evil", "https://evil.example.com", null]) {
    const w = world("reception");
    await handleGoogleOAuthStart(bad, w.deps);
    assert.equal(JSON.parse(Buffer.from(w.states[0], "base64url").toString()).rt, "/onboarding", `${bad}: safe returnTo`);
  }
  const anon = await handleGoogleOAuthStart(null, {
    ...world("reception").deps,
    session: async () => ({ ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) }),
  });
  assert.equal(anon.status, 401, "no session: 401 as before");
  console.log("ok: Calendar OAuth start: vox / leads → 403 calendar_not_available before Google; reception unchanged");

  console.log("ALL SITE4 SITE-URL TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

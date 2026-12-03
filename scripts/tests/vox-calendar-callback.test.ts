// The Google Calendar OAuth callback is reception-only: on the vox (or leads)
// site it answers 404 BEFORE the session, any token exchange or any redirect
// (its redirects are built from the request host). Reception is unchanged:
// signed out it still redirects to /login. The REAL route handler is called.
// Mock hosts only (example.com).
// Run with: npx tsx scripts/tests/vox-calendar-callback.test.ts
import assert from "node:assert/strict";

const HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "callback-mock-proxy-secret";

async function main() {
  process.env.SITE_HOSTS = HOSTS;
  process.env.SITE_PROXY_SECRET = SECRET;
  process.env.DATABASE_URL ??= "postgres://mock:mock@127.0.0.1:1/mock";
  const { NextRequest } = await import("next/server");
  const { GET } = await import("../../app/api/onboarding/google/callback/route");
  const { calendarCallbackRefusal } = await import("../../lib/google-oauth-start");
  const URL_ = "http://localhost:8080/api/onboarding/google/callback?code=c&state=s";
  const req = (headers: Record<string, string>) => new NextRequest(URL_, { headers });

  // Vox (real Host) and vox through the relay: one bare 404, no Location.
  for (const h of <Record<string, string>[]>[
    { host: "vox.aitamara.example.com" },
    { host: "aitamara.example.com", "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET },
    { host: "leads.aitamara.example.com" },
  ]) {
    const res = await GET(req(h));
    assert.equal(res.status, 404, `${JSON.stringify(h)}: 404`);
    assert.equal(res.headers.get("location"), null, "no redirect");
  }
  console.log("ok: vox / relayed vox / leads → 404 before any redirect or token exchange");

  // A forged relay pair (wrong secret) is reception: not refused by this gate.
  assert.equal(calendarCallbackRefusal(new Headers({ host: "aitamara.example.com", "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": "nope" })), null);
  // Reception and SITE_HOSTS unset: the gate lets the request through.
  assert.equal(calendarCallbackRefusal(new Headers({ host: "aitamara.example.com" })), null);
  assert.equal(calendarCallbackRefusal(new Headers({ host: "vox.aitamara.example.com" }), {}), null, "SITE_HOSTS unset: today");
  console.log("ok: reception (and SITE_HOSTS unset) pass the gate unchanged");
  console.log("ALL VOX CALENDAR CALLBACK TESTS PASSED");
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});

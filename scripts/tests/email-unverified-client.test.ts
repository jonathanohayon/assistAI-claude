// The client side of the verified gate (lib/email-unverified-client.ts): the
// fetch wrapper sends the browser to verification on 403 email_unverified
// from a same-origin /api/ route, once, and leaves every other answer alone.
// Run with:  npx tsx scripts/tests/email-unverified-client.test.ts
import assert from "node:assert/strict";

import {
  installEmailUnverifiedRedirect,
  isEmailUnverifiedBody,
  isEmailUnverifiedResponse,
  verifyEmailHref,
} from "../../lib/email-unverified-client";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function main() {
  assert.equal(isEmailUnverifiedBody({ error: "email_unverified" }), true);
  assert.equal(isEmailUnverifiedBody({ error: "forbidden" }), false);
  assert.equal(isEmailUnverifiedBody(null), false);
  assert.equal(await isEmailUnverifiedResponse(json(403, { error: "email_unverified" })), true);
  assert.equal(await isEmailUnverifiedResponse(json(403, { error: "Forbidden" })), false);
  assert.equal(await isEmailUnverifiedResponse(json(401, { error: "email_unverified" })), false, "only a 403");
  assert.equal(await isEmailUnverifiedResponse(new Response("not json", { status: 403 })), false);

  assert.equal(verifyEmailHref({ site: "reception", locale: "fr", email: "a+b@example.com" }), "/fr/verify-email?email=a%2Bb%40example.com");
  assert.equal(verifyEmailHref({ site: "vox", locale: "en" }), "/en/verification");

  const answers: Record<string, Response> = {};
  const visits: string[] = [];
  const win = {
    fetch: (async (input: RequestInfo | URL) => answers[String(input)]) as typeof fetch,
    location: { origin: "https://example.test", assign: (u: string) => void visits.push(u) },
  };
  const uninstall = installEmailUnverifiedRedirect(win, "/fr/verify-email");

  answers["/api/dashboard/config"] = json(200, { ok: true });
  const ok = await win.fetch("/api/dashboard/config");
  assert.equal(ok.status, 200);
  assert.deepEqual(visits, [], "a normal answer: no redirect");

  answers["/api/dashboard/config?x"] = json(403, { error: "Forbidden" });
  await win.fetch("/api/dashboard/config?x");
  assert.deepEqual(visits, [], "another 403: no redirect");

  answers["https://other.example/api/x"] = json(403, { error: "email_unverified" });
  await win.fetch("https://other.example/api/x");
  assert.deepEqual(visits, [], "another origin: no redirect");

  answers["/api/onboarding/provision"] = json(403, { error: "email_unverified" });
  const r = await win.fetch("/api/onboarding/provision", { method: "POST" });
  assert.deepEqual(visits, ["/fr/verify-email"], "the gate's refusal: sent to verification");
  assert.deepEqual(await r.json(), { error: "email_unverified" }, "the caller still gets the unread body");
  await win.fetch("/api/onboarding/provision", { method: "POST" });
  assert.equal(visits.length, 1, "redirected once");

  uninstall();
  assert.notEqual(win.fetch.name, "wrapped");
  console.log("ALL EMAIL-UNVERIFIED CLIENT TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

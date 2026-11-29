// SITE3: resolveSite (the relay pair, then the real Host) and the client IP
// (lib/rate-limit.ts clientIp → lib/site-resolve.ts relayedClientIp).
// Mock hosts only (example.com). Run with:  npx tsx scripts/tests/site-resolve.test.ts

import assert from "node:assert/strict";

import { clientIp } from "../../lib/rate-limit";
import { relayedClientIp, resolveSite, type SiteEnv } from "../../lib/site-resolve";

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "site3-mock-proxy-secret";
const ON: SiteEnv = { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET };
const h = (init: Record<string, string>) => new Headers(init);
const relay = (host: string, secret = SECRET, extra: Record<string, string> = {}) =>
  h({ host: "aitamara.example.com", "x-tamara-site-host": host, "x-tamara-site-proxy-secret": secret, ...extra });

const RECEPTION = { site: "reception", origin: "https://aitamara.example.com", host: null };

// ── The relay pair ───────────────────────────────────────────────────────
assert.deepEqual(resolveSite(relay("vox.aitamara.example.com"), ON), {
  site: "vox",
  origin: "https://vox.aitamara.example.com",
  host: "vox.aitamara.example.com",
}, "a good secret: the relayed host decides");
assert.deepEqual(resolveSite(relay("VOX.aitamara.example.com:443"), ON).site, "vox", "the relayed host is normalised");
assert.deepEqual(resolveSite(relay("vox.aitamara.example.com", "wrong-secret"), ON), RECEPTION, "a wrong secret → reception");
assert.deepEqual(resolveSite(relay("vox.aitamara.example.com", SECRET + "x"), ON), RECEPTION, "a longer secret → reception");
assert.deepEqual(resolveSite(relay("vox.aitamara.example.com", ""), ON), RECEPTION, "an empty secret → reception");
assert.deepEqual(
  resolveSite(h({ host: "aitamara.example.com", "x-tamara-site-host": "vox.aitamara.example.com" }), ON),
  RECEPTION,
  "a relayed host without the secret → reception",
);
assert.deepEqual(resolveSite(relay("evil.example.net"), ON), RECEPTION, "a relayed host outside the allow-list → reception");
assert.deepEqual(
  resolveSite(relay("vox.aitamara.example.com"), { SITE_HOSTS: HOSTS }),
  { site: "reception", origin: "https://aitamara.example.com", host: "aitamara.example.com" },
  "SITE_PROXY_SECRET unset → the pair is ignored entirely (the real Host decides)",
);
assert.deepEqual(
  resolveSite(relay("vox.aitamara.example.com", "", {}), { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: "" }).host,
  "aitamara.example.com",
  "an empty SITE_PROXY_SECRET counts as unset",
);
{
  // Unset secret + the vox Host itself: the real Host still resolves.
  const r = resolveSite(h({ host: "vox.aitamara.example.com", "x-tamara-site-proxy-secret": "anything" }), { SITE_HOSTS: HOSTS });
  assert.equal(r.site, "vox");
}

// ── The real Host ────────────────────────────────────────────────────────
assert.equal(resolveSite(h({ host: "vox.aitamara.example.com" }), ON).site, "vox", "the real vox Host");
assert.equal(resolveSite(h({ host: "leads.aitamara.example.com:8080" }), ON).site, "leads", "the port is dropped");
assert.deepEqual(resolveSite(h({ host: "www.aitamara.example.com" }), ON), {
  site: "reception",
  origin: "https://aitamara.example.com",
  host: "www.aitamara.example.com",
}, "an alias host keeps its own host, the origin stays canonical");
assert.deepEqual(
  resolveSite(h({ host: "aitamara.example.com", "x-forwarded-host": "vox.aitamara.example.com" }), ON).site,
  "reception",
  "X-Forwarded-Host is ignored",
);
assert.deepEqual(
  resolveSite(h({ host: "unknown.example.org", "x-forwarded-host": "vox.aitamara.example.com" }), ON),
  RECEPTION,
  "an unknown host (with a spoofed X-Forwarded-Host) → reception",
);
assert.deepEqual(resolveSite(h({}), ON), RECEPTION, "no Host → reception");
assert.deepEqual(
  resolveSite(h({ host: "aitamara.example.com", "x-tamara-site": "vox" }), ON).site,
  "reception",
  "a client-set x-tamara-site is never an input",
);
assert.deepEqual(
  resolveSite(relay("aitamara.example.com", SECRET, { "x-tamara-site": "vox" }), ON).site,
  "reception",
  "a client-set x-tamara-site with a valid relay pair is never an input either",
);

// ── SITE_HOSTS unset / invalid → reception, no origin ────────────────────
const NONE = { site: "reception", origin: null, host: null };
assert.deepEqual(resolveSite(h({ host: "vox.aitamara.example.com" }), {}), NONE, "SITE_HOSTS unset");
assert.deepEqual(resolveSite(relay("vox.aitamara.example.com"), { SITE_PROXY_SECRET: SECRET }), NONE, "unset, even with a good relay pair");
{
  const errors: string[] = [];
  const orig = console.error;
  console.error = (m: string) => errors.push(m);
  try {
    assert.deepEqual(resolveSite(h({ host: "vox.aitamara.example.com" }), { SITE_HOSTS: "vox=https://vox.example.com" }), NONE, "invalid");
    resolveSite(h({ host: "vox.aitamara.example.com" }), { SITE_HOSTS: "vox=https://vox.example.com" });
  } finally {
    console.error = orig;
  }
  assert.equal(errors.length, 1, "an invalid SITE_HOSTS logs once, not per request");
}

// ── Client IP ────────────────────────────────────────────────────────────
const prev = { ...process.env };
try {
  process.env.SITE_HOSTS = HOSTS;
  process.env.SITE_PROXY_SECRET = SECRET;
  const forged = h({ "x-real-ip": "198.51.100.7", "x-tamara-client-ip": "203.0.113.66" });
  assert.equal(clientIp(forged), "198.51.100.7", "a forged x-tamara-client-ip without the secret is ignored");
  assert.equal(
    clientIp(h({ "x-real-ip": "198.51.100.7", "x-tamara-client-ip": "203.0.113.66", "x-tamara-site-proxy-secret": "wrong" })),
    "198.51.100.7",
    "with a wrong secret too",
  );
  assert.equal(
    clientIp(relay("vox.aitamara.example.com", SECRET, { "x-real-ip": "198.51.100.7", "x-tamara-client-ip": " 203.0.113.66 " })),
    "203.0.113.66",
    "with the secret: the relayed client IP",
  );
  assert.equal(
    clientIp(relay("vox.aitamara.example.com", SECRET, { "x-real-ip": "198.51.100.7" })),
    "198.51.100.7",
    "a valid relay without a client IP → today's source",
  );
  delete process.env.SITE_PROXY_SECRET;
  assert.equal(
    clientIp(relay("vox.aitamara.example.com", SECRET, { "x-real-ip": "198.51.100.7", "x-tamara-client-ip": "203.0.113.66" })),
    "198.51.100.7",
    "SITE_PROXY_SECRET unset → today's source, whatever the headers",
  );
  // Today's order, byte-identical (also in client-ip.test.ts).
  assert.equal(clientIp(h({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" })), "198.51.100.1");
  assert.equal(clientIp(h({})), "unknown");
} finally {
  for (const k of ["SITE_HOSTS", "SITE_PROXY_SECRET"]) {
    if (prev[k] === undefined) delete process.env[k];
    else process.env[k] = prev[k];
  }
}
assert.equal(relayedClientIp(relay("vox.aitamara.example.com", SECRET, { "x-tamara-client-ip": "203.0.113.66" }), ON), "203.0.113.66");
assert.equal(relayedClientIp(h({ "x-tamara-client-ip": "203.0.113.66" }), ON), null);

console.log("site-resolve: ok");

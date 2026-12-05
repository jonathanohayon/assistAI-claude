// Preloaded into the production server of scripts/per-host-auth-prod-db.sh
// (`node --import <this> next start`). Nothing leaves the machine:
//   - fetch to api.resend.com is RECORDED (the e-mail Resend would have sent)
//     and answered locally with a mock id;
//   - fetch to Google's OIDC discovery document is answered locally with a
//     canned document (Auth.js needs the authorization endpoint to build the
//     consent URL; the URL is asserted, never opened);
//   - every other non-loopback fetch, http.request or https.request is
//     BLOCKED (recorded, then it throws).
// Every event is one JSON line appended to PER_HOST_AUTH_RECORD.
import { appendFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

const RECORD = process.env.PER_HOST_AUTH_RECORD;
if (!RECORD) throw new Error("per-host-auth outbound hook: PER_HOST_AUTH_RECORD is unset");

const record = (event) => appendFileSync(RECORD, `${JSON.stringify({ at: Date.now(), ...event })}\n`);
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

const GOOGLE_DISCOVERY = {
  issuer: "https://accounts.google.com",
  authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
  token_endpoint: "https://oauth2.googleapis.com/token",
  userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
  jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
  response_types_supported: ["code"],
  subject_types_supported: ["public"],
  id_token_signing_alg_values_supported: ["RS256"],
};

const realFetch = globalThis.fetch;
globalThis.fetch = async function recordingFetch(input, init) {
  const req = new Request(input, init);
  const u = new URL(req.url);
  if (LOOPBACK.has(u.hostname)) return realFetch(input, init);
  if (u.hostname === "api.resend.com") {
    const body = await req.text();
    record({ kind: "email", method: req.method, path: u.pathname, body: body ? JSON.parse(body) : null });
    return new Response(JSON.stringify({ id: "mock-email-id" }), { status: 200, headers: { "content-type": "application/json" } });
  }
  if (u.hostname === "accounts.google.com" && u.pathname === "/.well-known/openid-configuration") {
    record({ kind: "google_discovery_faked" });
    return new Response(JSON.stringify(GOOGLE_DISCOVERY), { status: 200, headers: { "content-type": "application/json" } });
  }
  record({ kind: "blocked_fetch", host: u.hostname, path: u.pathname });
  throw new TypeError(`per-host-auth: outbound fetch blocked (${u.hostname})`);
};

for (const mod of [http, https]) {
  for (const name of ["request", "get"]) {
    const real = mod[name];
    mod[name] = function guarded(...args) {
      const a = args[0];
      const host = typeof a === "string" || a instanceof URL ? new URL(a).hostname : (a?.hostname ?? a?.host ?? "localhost");
      if (!LOOPBACK.has(String(host).replace(/:\d+$/, ""))) {
        record({ kind: "blocked_http", host: String(host) });
        throw new Error(`per-host-auth: outbound ${name} blocked (${host})`);
      }
      return real.apply(this, args);
    };
  }
}

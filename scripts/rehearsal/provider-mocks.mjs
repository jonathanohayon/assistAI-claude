// ═══════════════════════════════════════════════════════════════════════
//  REHEARSAL PROVIDER MOCKS — a preload for a LOCAL production build
// ═══════════════════════════════════════════════════════════════════════
//
// What it is: a module loaded into the Next server BEFORE the app, with
//   NODE_OPTIONS="--import /ABSOLUTE/PATH/TO/scripts/rehearsal/provider-mocks.mjs"
// It answers the number providers in-process (Twilio, the LiveKit SIP trunk,
// a mock customer agent) and BLOCKS every other outbound request. Nothing it
// answers ever leaves the machine.
//
// ── How to run the day-one rehearsal ────────────────────────────────────
//   1. A LOCAL Postgres only (the preload refuses to start otherwise):
//        export DATABASE_URL=postgres://postgres:postgres@localhost:5432/rehearsal
//      then apply the migrations to it as you usually do.
//   2. Build normally (the build needs the network for next/font/google, so
//      it runs WITHOUT the preload):   npm run build
//   3. Start with the stage-2 env + the mock provider env + the preload:
//        SITES_LIVE=vox \
//        EMAIL_FROM_VOX="Vox Tamara <no-reply@example.com>" \
//        CONNECTOR_NUMBERS=on CONNECTORS_WRITE=on CLIENT_AGENT=all \
//        TWILIO_ACCOUNT_SID=AC00000000000000000000000000000000 \
//        TWILIO_AUTH_TOKEN=rehearsal-mock-token \
//        TWILIO_TRUNK_SID=TK00000000000000000000000000000000 \
//        LIVEKIT_URL=https://livekit.rehearsal.example.com \
//        LIVEKIT_API_KEY=rehearsal LIVEKIT_API_SECRET=rehearsal-mock-secret-0000000000 \
//        NEXT_TELEMETRY_DISABLED=1 \
//        NODE_OPTIONS="--import $PWD/scripts/rehearsal/provider-mocks.mjs" \
//        npm run start
//      AUTH_URL stays UNSET; RESEND_API_KEY must be UNSET (the preload refuses
//      to start with it): the sign-up code then goes to the server console
//      (lib/email.ts sendVerificationEmail's "EMAIL FALLBACK" block prints
//      the code) and to the events table (verification_email_sent, metadata.devCode).
//   4. In the wizard, give the agent the address
//        https://agent.rehearsal.example.com/answer
//      the mock agent answers the test in ~150 ms. .../slow answers after
//      3 s (rehearses the timeout), .../fail answers 500 (http_status).
//   5. Stop the server (Ctrl-C): the preload prints a summary of what it
//      mocked and what it BLOCKED. Every BLOCKED line is a provider call the
//      path tried to make: read them.
//
// Failure knobs (env, read on each request):
//   REHEARSAL_TWILIO_PURCHASE_FAIL=1 → the purchase answers 400 (claim → 502
//     purchase_failed, stage "purchase", nothing bought);
//   REHEARSAL_LIVEKIT_FAIL=1 → the trunk calls answer 503 (claim → rollback:
//     the mock number is released, claim "failed", 502 purchase_failed).
//
// ── A real call cannot run locally ──────────────────────────────────────
// No SIP trunk, no worker, no LiveKit room: nobody can dial the mock number.
// For the call log, SEED rows instead (same DB as the server). The minimal
// shape (one inbound call on the claimed number, attributed to the connector):
//
//   INSERT INTO calls (user_id, from_number, to_number, call_id, transcript,
//                      summary, duration_seconds, product, connector_id)
//   VALUES ('<user uuid>', '+15550000001', '<the claimed +97225550… number>',
//           'a1b2c3d4e5f60718',                       -- 16 hex = the worker's id form
//           '[{"role":"user","text":"Bonjour"},{"role":"assistant","text":"Bonjour, comment puis-je aider ?"}]',
//           'Rehearsal call (seeded).', 42, 'connect', '<connector uuid>');
//   INSERT INTO events (user_id, level, source, event, message, metadata) VALUES
//     ('<user uuid>', 'info', 'agent', 'call_started', 'Call started (seed)',
//      '{"callId":"a1b2c3d4e5f60718","origin":{"kind":"sip"}}'),
//     ('<user uuid>', 'info', 'agent', 'call_ended', 'Call ended (seed)',
//      '{"callId":"a1b2c3d4e5f60718","durationSeconds":42}');
//
// Keep origin.kind "sip" (or no origin) and a call_id that does not start
// with livetest- / callme__ / campaign__: lib/calls/query.ts inboundPredicate
// hides those. call_ended's created_at should be after call_started's.
//
// ── What it intercepts ──────────────────────────────────────────────────
//   globalThis.fetch       — Twilio, LiveKit Twirp, the mock agent; local
//                            hosts pass through; anything else → throws
//                            "[rehearsal] BLOCKED <host>".
//   https.request / http.request / get — the mock agent (lib/net/safe-url.ts
//                            talks to the customer's agent this way); local
//                            hosts pass; anything else → an 'error' event.
//   dns.lookup / dns.promises.lookup — the mock agent's name resolves to a
//                            fixed public address (never connected to);
//                            local names pass; anything else → BLOCKED.
//   net.Socket#connect     — the last line: any TCP / TLS connect to a
//                            non-local host is BLOCKED (covers every client
//                            that bypasses the layers above).
// Startup guards (throw: the server does not start): DATABASE_URL not local,
// RESEND_API_KEY set, LIVEKIT_URL not the mock host, TWILIO_ACCOUNT_SID not
// the all-zero mock.
//
// The browser's own requests (fonts, voice samples) are not the server's:
// this preload does not see them.
//
// ── Every outbound call on the rehearsal path, and what happens to it ────
//   sign-up code / resend / password-reset / welcome e-mails: EMAIL_FROM_VOX
//     set + no RESEND_API_KEY → no network: lib/email.ts prints the "EMAIL
//     FALLBACK (no RESEND_API_KEY)" block (the sign-up code is in it,
//     sendVerificationEmail) and returns ok; lib/verification-limits/issue.ts
//     logs the code as metadata.devCode. (EMAIL_FROM_VOX unset would REFUSE
//     the sign-up instead: lib/site-email.ts senderForSite.)
//   admin alerts (number purchased, vox_check_not_configured, …): e-mail →
//     the same console fallback; WhatsApp → with WHATSAPP_* unset,
//     lib/whatsapp.ts answers "non configuré" without any request. Keep
//     WHATSAPP_* and ADMIN_ALERT_WHATSAPP unset (else graph.facebook.com is BLOCKED).
//   wizard step 1 (create): the agent's host is resolved (safe-url DNS) →
//     MOCKED for agent.rehearsal.example.com; any other host → BLOCKED →
//     400 unsafe_url. tamaravox: a numberless create asks nothing
//     (lib/connectors/write.ts voxCheck([])); TAMARAVOX_URL is not needed.
//   wizard step 2 (test): one HTTPS POST to the agent → MOCKED.
//   wizard step 3: propose → Twilio search → MOCKED; claim → Twilio purchase
//     + LiveKit ListSIPInboundTrunk / UpdateSIPInboundTrunk → MOCKED.
//   agent delete: Twilio DELETE + LiveKit numbers.remove → MOCKED.
//   call log (/compte/appels): DB only (lib/calls/query.ts) → seed rows.
//   billing (/compte/facturation): the page is DB only. "Pay" → HYP
//     (lib/hyp.ts createPaymentUrl): with HYP_TERMINAL / HYP_PASSP / HYP_KEY
//     unset it throws BEFORE any request → the route answers 500 (its own
//     switches, PLAN_CHECKOUT / PRODUCT_ORDERS / the payment base, may refuse
//     earlier with their own codes); with them
//     set, icom.yaad.net is BLOCKED → 500. Payment cannot be rehearsed locally.
//   anything else (OpenAI summaries, xAI / Google voices, Google OAuth,
//     tamaravox) is not on this path; if it is reached, it is BLOCKED and
//     shows in the summary.

import dns from "node:dns";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Readable } from "node:stream";

const TAG = "[rehearsal]";

export const MOCK_AGENT_HOST = "agent.rehearsal.example.com";
export const MOCK_LIVEKIT_HOST = "livekit.rehearsal.example.com";
export const MOCK_TWILIO_ACCOUNT_SID = "AC" + "0".repeat(32);
/** The address the mock agent's name resolves to: public (passes safe-url), never connected to. */
const MOCK_AGENT_ADDRESS = "93.184.215.14";
const MOCK_NUMBER_PREFIX = "+97225550";

// ── Install once ─────────────────────────────────────────────────────────
if (!globalThis.__rehearsalMocks) install();

function install() {
  guardEnv(process.env);

  const stats = { mocked: new Map(), blocked: new Map() };
  const twilio = { bought: new Map() }; // sid → { phone_number, friendly_name, trunk_sid }
  const trunkId = () => process.env.LIVEKIT_INBOUND_TRUNK_SID || "ST_REHEARSAL0001";
  const trunk = { numbers: new Set() };

  const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
  const mocked = (what) => bump(stats.mocked, what);
  const block = (host, via) => {
    bump(stats.blocked, host);
    console.error(`${TAG} BLOCKED ${host} (${via})`);
    return new Error(`${TAG} BLOCKED ${host}`);
  };

  // ── fetch ──────────────────────────────────────────────────────────────
  const realFetch = globalThis.fetch;
  globalThis.fetch = async function rehearsalFetch(input, init = {}) {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (isLocalHost(url.hostname)) return realFetch(input, init);
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const body = await bodyText(input, init);
    const answer = route({ host: url.hostname.toLowerCase(), path: url.pathname, query: url.searchParams, method, body });
    if (!answer) throw block(url.hostname, `fetch ${method} ${url.pathname}`);
    if (answer.delayMs) await sleep(answer.delayMs);
    return new Response(answer.status === 204 ? null : JSON.stringify(answer.json), {
      status: answer.status,
      headers: { "content-type": "application/json" },
    });
  };

  // ── http(s).request / get ──────────────────────────────────────────────
  for (const [mod, proto] of [
    [https, "https:"],
    [http, "http:"],
  ]) {
    const realRequest = mod.request;
    const patched = function rehearsalRequest(...args) {
      const { host, path, method, cb } = requestTarget(args, proto);
      if (isLocalHost(host)) return realRequest.apply(mod, args);
      return fakeClientRequest({ host, path, method, cb, route, block });
    };
    mod.request = patched;
    mod.get = function rehearsalGet(...args) {
      const req = patched(...args);
      req.end();
      return req;
    };
  }

  // ── dns ────────────────────────────────────────────────────────────────
  const realLookup = dns.lookup;
  dns.lookup = function rehearsalLookup(hostname, options, callback) {
    const cb = typeof options === "function" ? options : callback;
    const all = typeof options === "object" && options?.all === true;
    if (isLocalHost(hostname)) return realLookup.apply(dns, arguments);
    if (hostname.toLowerCase() === MOCK_AGENT_HOST) {
      mocked("dns agent");
      return process.nextTick(() => (all ? cb(null, [{ address: MOCK_AGENT_ADDRESS, family: 4 }]) : cb(null, MOCK_AGENT_ADDRESS, 4)));
    }
    const err = Object.assign(block(hostname, "dns.lookup"), { code: "ENOTFOUND" });
    process.nextTick(() => cb(err));
  };
  const realPromisesLookup = dns.promises.lookup;
  dns.promises.lookup = async function rehearsalPromisesLookup(hostname, options) {
    if (isLocalHost(hostname)) return realPromisesLookup.call(dns.promises, hostname, options);
    if (hostname.toLowerCase() === MOCK_AGENT_HOST) {
      mocked("dns agent");
      const one = { address: MOCK_AGENT_ADDRESS, family: 4 };
      return options?.all ? [one] : one;
    }
    throw Object.assign(block(hostname, "dns.promises.lookup"), { code: "ENOTFOUND" });
  };

  // ── net.Socket#connect: the last line ──────────────────────────────────
  const realConnect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function rehearsalConnect(...args) {
    const target = connectTarget(args);
    if (target.path !== undefined || isLocalHost(target.host ?? "localhost")) return realConnect.apply(this, args);
    const err = block(target.host, "socket connect");
    process.nextTick(() => this.destroy(err));
    return this;
  };

  // ── The mocked providers ───────────────────────────────────────────────
  function route({ host, path, query, method, body }) {
    if (host === "api.twilio.com") return twilioRoute({ path, query, method, body });
    if (host === MOCK_LIVEKIT_HOST) return livekitRoute({ path, method, body });
    if (host === MOCK_AGENT_HOST) return agentRoute({ path, method });
    return null;
  }

  function twilioRoute({ path, query, method, body }) {
    const base = `/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}`;
    if (!path.startsWith(`${base}/`)) return null;
    const rest = path.slice(base.length);

    // lib/twilio-numbers.ts searchAvailableNumbers: GET …/AvailablePhoneNumbers/IL/Local.json
    const search = /^\/AvailablePhoneNumbers\/([A-Z]{2})\/Local\.json$/.exec(rest);
    if (method === "GET" && search) {
      mocked("twilio search");
      const size = Math.min(Number(query.get("PageSize") ?? 5) || 5, 50);
      const taken = new Set([...twilio.bought.values()].map((n) => n.phone_number));
      const list = [];
      for (let i = 1; search[1] === "IL" && list.length < size && i < 1000; i++) {
        const e164 = `${MOCK_NUMBER_PREFIX}${String(i).padStart(3, "0")}`;
        if (taken.has(e164)) continue;
        list.push({
          friendly_name: `(02) 555-0${String(i).padStart(3, "0")}`,
          phone_number: e164,
          locality: "Jerusalem (mock)",
          region: "Jerusalem District",
          iso_country: "IL",
          capabilities: { voice: true, SMS: false, MMS: false },
        });
      }
      return { status: 200, json: { available_phone_numbers: list, uri: path } };
    }

    // lib/twilio-numbers.ts purchaseNumber: POST …/IncomingPhoneNumbers.json (form)
    if (method === "POST" && rest === "/IncomingPhoneNumbers.json") {
      mocked("twilio purchase");
      const form = new URLSearchParams(body);
      const phone = form.get("PhoneNumber") ?? "";
      if (process.env.REHEARSAL_TWILIO_PURCHASE_FAIL === "1") {
        return { status: 400, json: { code: 21452, message: "Rehearsal: purchase failure injected", status: 400 } };
      }
      if (!phone.startsWith(MOCK_NUMBER_PREFIX) || !form.get("TrunkSid")) {
        return { status: 400, json: { code: 21421, message: "Rehearsal: PhoneNumber must be a +97225550 mock and TrunkSid set", status: 400 } };
      }
      if ([...twilio.bought.values()].some((n) => n.phone_number === phone)) {
        return { status: 400, json: { code: 21422, message: "Rehearsal: number not available", status: 400 } };
      }
      const sid = `PN${hex32()}`;
      const row = {
        sid,
        account_sid: process.env.TWILIO_ACCOUNT_SID,
        phone_number: phone,
        friendly_name: form.get("FriendlyName") ?? phone,
        trunk_sid: form.get("TrunkSid"),
        voice_method: form.get("VoiceMethod") ?? "POST",
        capabilities: { voice: true, sms: false, mms: false, fax: false },
        status: "in-use",
        date_created: new Date().toUTCString(),
      };
      twilio.bought.set(sid, row);
      return { status: 201, json: row };
    }

    // lib/twilio-numbers.ts releaseNumber: DELETE …/IncomingPhoneNumbers/PN….json → 204 (404 tolerated by the code)
    const release = /^\/IncomingPhoneNumbers\/(PN[0-9a-f]{32})\.json$/.exec(rest);
    if (method === "DELETE" && release) {
      mocked("twilio release");
      if (!twilio.bought.delete(release[1])) return { status: 404, json: { code: 20404, message: "Rehearsal: not found", status: 404 } };
      return { status: 204, json: null };
    }
    return null; // any other Twilio path → BLOCKED
  }

  // livekit-server-sdk TwirpRpc: POST /twirp/livekit.SIP/<Method>, JSON both ways.
  function livekitRoute({ path, method, body }) {
    if (method !== "POST") return null;
    const m = /^\/twirp\/livekit\.SIP\/(ListSIPInboundTrunk|UpdateSIPInboundTrunk)$/.exec(path);
    if (!m) return null;
    mocked(`livekit ${m[1]}`);
    if (process.env.REHEARSAL_LIVEKIT_FAIL === "1") return { status: 503, json: { code: "unavailable", msg: "Rehearsal: LiveKit failure injected" } };
    const info = () => ({ sip_trunk_id: trunkId(), name: "rehearsal inbound trunk", numbers: [...trunk.numbers] });
    if (m[1] === "ListSIPInboundTrunk") return { status: 200, json: { items: [info()] } };
    let req = {};
    try {
      req = JSON.parse(body || "{}");
    } catch {
      return { status: 400, json: { code: "malformed", msg: "Rehearsal: bad JSON" } };
    }
    const id = req.sipTrunkId ?? req.sip_trunk_id;
    if (id !== trunkId()) return { status: 404, json: { code: "not_found", msg: "Rehearsal: unknown trunk" } };
    const numbers = req.update?.numbers ?? {};
    for (const n of numbers.add ?? []) trunk.numbers.add(n);
    for (const n of numbers.remove ?? []) trunk.numbers.delete(n);
    return { status: 200, json: info() };
  }

  // The customer's agent (lib/tools/client-agent-test.ts reads a non-empty `answer`).
  function agentRoute({ path, method }) {
    if (method !== "POST") return { status: 405, json: { error: "method" } };
    mocked("agent answer");
    if (path.startsWith("/fail")) return { status: 500, json: { error: "rehearsal failure" } };
    return { status: 200, json: { answer: "Nous sommes ouverts du dimanche au jeudi, de 9 h à 18 h." }, delayMs: path.startsWith("/slow") ? 3000 : 150 };
  }

  // ── The summary ────────────────────────────────────────────────────────
  const api = {
    stats: () => ({
      mocked: Object.fromEntries(stats.mocked),
      blocked: Object.fromEntries(stats.blocked),
      blockedTotal: [...stats.blocked.values()].reduce((a, b) => a + b, 0),
      twilioNumbers: [...twilio.bought.values()].map((n) => n.phone_number),
      trunkNumbers: [...trunk.numbers],
    }),
    reset: () => {
      stats.mocked.clear();
      stats.blocked.clear();
      twilio.bought.clear();
      trunk.numbers.clear();
    },
  };
  globalThis.__rehearsalMocks = api;
  process.on("exit", () => {
    const s = api.stats();
    console.error(`${TAG} summary: mocked ${JSON.stringify(s.mocked)}; BLOCKED ${s.blockedTotal} ${JSON.stringify(s.blocked)}`);
  });
  console.error(`${TAG} provider mocks active: Twilio + LiveKit (${MOCK_LIVEKIT_HOST}) + agent (${MOCK_AGENT_HOST}) mocked; every other host BLOCKED`);
}

// ── Helpers ──────────────────────────────────────────────────────────────

function guardEnv(env) {
  const problems = [];
  if (env.DATABASE_URL) {
    let host = "";
    try {
      host = new URL(env.DATABASE_URL).hostname;
    } catch {
      host = "(unparsable)";
    }
    if (!isLocalHost(host)) problems.push(`DATABASE_URL must point at a LOCAL database (got host ${host})`);
  }
  if (env.RESEND_API_KEY) problems.push("RESEND_API_KEY must be UNSET (e-mails go to the console)");
  if (env.LIVEKIT_URL) {
    let host = "";
    try {
      host = new URL(env.LIVEKIT_URL.replace(/^wss?:\/\//, "https://")).hostname;
    } catch {
      host = "(unparsable)";
    }
    if (host !== MOCK_LIVEKIT_HOST) problems.push(`LIVEKIT_URL must be https://${MOCK_LIVEKIT_HOST} (got host ${host})`);
  }
  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_ACCOUNT_SID !== MOCK_TWILIO_ACCOUNT_SID) {
    problems.push(`TWILIO_ACCOUNT_SID must be the mock ${MOCK_TWILIO_ACCOUNT_SID}`);
  }
  if (problems.length) throw new Error(`${TAG} refusing to start:\n  - ${problems.join("\n  - ")}`);
}

export function isLocalHost(host) {
  const h = String(host ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || h === "0.0.0.0" || /^127\.\d+\.\d+\.\d+$/.test(h) || h === "::ffff:127.0.0.1";
}

async function bodyText(input, init) {
  const b = init.body ?? (input instanceof Request ? await input.clone().text() : undefined);
  if (b === undefined || b === null) return "";
  if (typeof b === "string") return b;
  if (b instanceof URLSearchParams) return b.toString();
  if (b instanceof ArrayBuffer || ArrayBuffer.isView(b)) return Buffer.from(b.buffer ?? b).toString("utf8");
  return String(b);
}

function requestTarget(args, proto) {
  let url = null;
  let opts = {};
  let cb;
  for (const a of args) {
    if (typeof a === "string") url = new URL(a);
    else if (a instanceof URL) url = a;
    else if (typeof a === "function") cb = a;
    else if (a && typeof a === "object") opts = a;
  }
  const host = (opts.hostname ?? opts.host ?? url?.hostname ?? "localhost").toString().replace(/:\d+$/, "");
  const path = opts.path ?? (url ? `${url.pathname}${url.search}` : "/");
  return { host, path: path.split("?")[0], method: (opts.method ?? "GET").toUpperCase(), cb, proto };
}

function fakeClientRequest({ host, path, method, cb, route, block }) {
  const req = new EventEmitter();
  const chunks = [];
  let done = false;
  req.write = (c) => {
    if (c !== undefined) chunks.push(Buffer.from(c));
    return true;
  };
  req.setTimeout = () => req;
  req.setHeader = () => undefined;
  req.destroy = (err) => {
    if (done) return req;
    done = true;
    if (err) process.nextTick(() => req.emit("error", err));
    return req;
  };
  req.end = (c) => {
    if (c !== undefined && typeof c !== "function") req.write(c);
    const answer = route({ host: host.toLowerCase(), path, query: new URLSearchParams(), method, body: Buffer.concat(chunks).toString("utf8") });
    if (!answer) {
      const err = block(host, `${method} ${path}`);
      process.nextTick(() => req.destroy(err));
      return req;
    }
    setTimeout(() => {
      if (done) return;
      const res = Readable.from(answer.status === 204 ? [] : [Buffer.from(JSON.stringify(answer.json))]);
      res.statusCode = answer.status;
      res.headers = { "content-type": "application/json" };
      if (cb) cb(res);
      req.emit("response", res);
    }, answer.delayMs ?? 0);
    return req;
  };
  return req;
}

function connectTarget(args) {
  const a = args[0];
  if (Array.isArray(a)) return connectTarget(a); // normalized args form
  if (a && typeof a === "object") return { host: a.host ?? "localhost", path: a.path };
  if (typeof a === "string" && Number.isNaN(Number(a))) return { path: a };
  return { host: typeof args[1] === "string" ? args[1] : "localhost" };
}

function hex32() {
  let s = "";
  for (let i = 0; i < 32; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

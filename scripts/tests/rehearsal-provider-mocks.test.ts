// The day-one rehearsal's provider mocks (scripts/rehearsal/provider-mocks.mjs):
//   - with the preload active, the REAL lib/twilio-numbers.ts functions and
//     the REAL Twilio provider (lib/phone/twilio-provider.ts: Twilio + the
//     LiveKit trunk through livekit-server-sdk) run search → purchase →
//     trunk add → release → trunk remove against the mocks, with the shapes
//     the code parses;
//   - the mock agent answers the REAL connector test (lib/tools/client-agent-test.ts,
//     through lib/net/safe-url.ts: dns + https.request);
//   - an unmocked host (OpenAI, Resend, an unmocked Twilio path, a raw
//     https.request, a DNS name, a raw socket) is BLOCKED and counted;
//   - nothing reaches the network: a sentinel under the preload's socket
//     guard records every TCP connect it lets through: none to a non-local host;
//   - the preload loaded with `node --import` blocks and prints its summary,
//     and refuses to start on a non-local DATABASE_URL.
// Mock data only: +97225550… numbers, example.com hosts, all-zero SIDs.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import dns from "node:dns";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(__dirname, "..", "..");
const PRELOAD = path.join(ROOT, "scripts", "rehearsal", "provider-mocks.mjs");

const MOCK_ENV = {
  TWILIO_ACCOUNT_SID: "AC" + "0".repeat(32),
  TWILIO_AUTH_TOKEN: "rehearsal-mock-token",
  TWILIO_TRUNK_SID: "TK" + "0".repeat(32),
  LIVEKIT_URL: "https://livekit.rehearsal.example.com",
  LIVEKIT_API_KEY: "rehearsal",
  LIVEKIT_API_SECRET: "rehearsal-mock-secret-00000000000000",
  LIVEKIT_INBOUND_TRUNK_SID: "ST_REHEARSAL0001",
};

type Stats = {
  mocked: Record<string, number>;
  blocked: Record<string, number>;
  blockedTotal: number;
  twilioNumbers: string[];
  trunkNumbers: string[];
};
declare global {
  var __rehearsalMocks: { stats(): Stats; reset(): void } | undefined;
}

// The sentinel: installed BEFORE the preload, so it sits under the preload's
// socket guard and only sees the connects the guard let through.
const passedConnects: string[] = [];
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function sentinel(this: net.Socket, ...args: unknown[]) {
  const a = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { host?: string; path?: string } | number | string;
  passedConnects.push(typeof a === "object" && a ? (a.path ?? a.host ?? "localhost") : typeof args[1] === "string" ? args[1] : "localhost");
  return (realConnect as (...x: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;

async function rejectsBlocked(p: Promise<unknown>, host: string, what: string) {
  await assert.rejects(p, (e: Error) => e.message.includes(`[rehearsal] BLOCKED ${host}`), what);
}

async function main() {
  for (const k of ["DATABASE_URL", "RESEND_API_KEY"]) delete process.env[k];
  Object.assign(process.env, MOCK_ENV);
  await import(pathToFileURL(PRELOAD).href);
  const mocks = globalThis.__rehearsalMocks!;
  assert.ok(mocks, "the preload installs itself");
  mocks.reset();

  // ── Twilio: the real helpers, round trip ───────────────────────────────
  const tw = await import("../../lib/twilio-numbers");
  const found = await tw.searchAvailableNumbers({ countryCode: "IL", limit: 3, voiceEnabled: true });
  assert.equal(found.length, 3);
  for (const n of found) {
    assert.match(n.phoneNumber, /^\+97225550\d{3}$/, "a +97225550 mock");
    assert.equal(n.capabilities.voice, true);
    assert.ok(n.locality, "a locality (the provider's label)");
  }
  const bought = await tw.purchaseNumber({ phoneNumber: found[0].phoneNumber, friendlyName: "connector claim rehearsal" });
  assert.match(bought.sid, /^PN[0-9a-f]{32}$/, "a PN + 32 hex sid");
  assert.equal(bought.phoneNumber, found[0].phoneNumber);
  assert.equal(bought.friendlyName, "connector claim rehearsal");
  assert.deepEqual(mocks.stats().twilioNumbers, [found[0].phoneNumber]);
  const again = await tw.searchAvailableNumbers({ countryCode: "IL", limit: 3 });
  assert.ok(!again.some((n) => n.phoneNumber === bought.phoneNumber), "a bought number is no longer offered");
  await assert.rejects(tw.purchaseNumber({ phoneNumber: bought.phoneNumber }), /Twilio purchase 400/, "the same number twice: Twilio's 400");
  await tw.releaseNumber(bought.sid);
  assert.deepEqual(mocks.stats().twilioNumbers, [], "released");
  await tw.releaseNumber(bought.sid); // 404 is tolerated by the code: idempotent

  // The failure knob: the purchase answers 400, nothing bought.
  process.env.REHEARSAL_TWILIO_PURCHASE_FAIL = "1";
  await assert.rejects(tw.purchaseNumber({ phoneNumber: found[1].phoneNumber }), /Twilio purchase 400/);
  delete process.env.REHEARSAL_TWILIO_PURCHASE_FAIL;
  assert.deepEqual(mocks.stats().twilioNumbers, []);

  // ── The real provider: Twilio + the LiveKit trunk (livekit-server-sdk) ──
  const { twilioProvider } = await import("../../lib/phone/twilio-provider");
  const offered = await twilioProvider.search({ countryCode: "IL", limit: 2 });
  assert.equal(offered.length, 2);
  assert.equal(offered[0].label, "Jerusalem (mock)");
  const p = await twilioProvider.purchase({ phoneNumber: offered[0].e164, friendlyName: "connector claim rehearsal-2" });
  await twilioProvider.addToTrunk(p.phoneNumber);
  assert.deepEqual(mocks.stats().trunkNumbers, [p.phoneNumber], "on the LiveKit allow-list");
  await twilioProvider.addToTrunk(p.phoneNumber); // idempotent: already listed
  await twilioProvider.release(p.sid);
  await twilioProvider.removeFromTrunk(p.phoneNumber);
  assert.deepEqual(mocks.stats().trunkNumbers, [], "off the allow-list");
  assert.deepEqual(mocks.stats().twilioNumbers, []);

  // ── The mock agent answers the real connector test (safe-url: dns + https.request) ──
  const { runClientAgentTest } = await import("../../lib/tools/client-agent-test");
  const pass = await runClientAgentTest({ url: "https://agent.rehearsal.example.com/answer", secret: "rehearsal-secret", language: "fr", mode: "voice" });
  assert.equal(pass.ok, true, `the mock agent passes: ${JSON.stringify(pass)}`);
  const fail = await runClientAgentTest({ url: "https://agent.rehearsal.example.com/fail", secret: null, language: "fr", mode: "voice" });
  assert.deepEqual([fail.ok, fail.ok ? null : fail.reason], [false, "http_status"]);

  const s1 = mocks.stats();
  assert.equal(s1.blockedTotal, 0, `nothing blocked on the mocked path: ${JSON.stringify(s1.blocked)}`);
  for (const k of ["twilio search", "twilio purchase", "twilio release", "livekit ListSIPInboundTrunk", "livekit UpdateSIPInboundTrunk", "agent answer"]) {
    assert.ok((s1.mocked[k] ?? 0) > 0, `mocked: ${k}`);
  }

  // ── Everything else is BLOCKED ─────────────────────────────────────────
  await rejectsBlocked(fetch("https://api.openai.com/v1/models"), "api.openai.com", "OpenAI");
  await rejectsBlocked(fetch("https://api.resend.com/emails", { method: "POST", body: "{}" }), "api.resend.com", "Resend");
  await rejectsBlocked(fetch("https://api.x.ai/v1/models"), "api.x.ai", "xAI");
  await rejectsBlocked(fetch("https://icom.yaad.net/p/?action=APISign"), "icom.yaad.net", "HYP");
  await rejectsBlocked(fetch("https://project.livekit.cloud/twirp/livekit.SIP/ListSIPInboundTrunk", { method: "POST" }), "project.livekit.cloud", "LiveKit cloud");
  await rejectsBlocked(
    fetch(`https://api.twilio.com/2010-04-01/Accounts/${MOCK_ENV.TWILIO_ACCOUNT_SID}/Messages.json`, { method: "POST", body: "To=%2B15550000001" }),
    "api.twilio.com",
    "an unmocked Twilio path",
  );
  await rejectsBlocked(
    fetch("https://livekit.rehearsal.example.com/twirp/livekit.SIP/DeleteSIPTrunk", { method: "POST", body: "{}" }),
    "livekit.rehearsal.example.com",
    "an unmocked LiveKit method",
  );
  await rejectsBlocked(
    new Promise((resolve, reject) => {
      const req = https.request("https://generativelanguage.googleapis.com/v1/models", { method: "GET" }, resolve);
      req.on("error", reject);
      req.end();
    }),
    "generativelanguage.googleapis.com",
    "a raw https.request",
  );
  await rejectsBlocked(dns.promises.lookup("www.googleapis.com"), "www.googleapis.com", "a DNS lookup");
  await rejectsBlocked(
    new Promise((resolve, reject) => {
      const sock = net.connect(443, "93.184.215.14", () => resolve(null));
      sock.on("error", reject);
    }),
    "93.184.215.14",
    "a raw socket",
  );
  const s2 = mocks.stats();
  assert.equal(s2.blockedTotal, 10, `every unmocked call counted: ${JSON.stringify(s2.blocked)}`);

  // ── Nothing reached the network ────────────────────────────────────────
  const remote = passedConnects.filter((h) => !/^(localhost|127\.|::1$|\/)/.test(h));
  assert.deepEqual(remote, [], "no connect to a non-local host got past the guard");

  // ── `node --import`: the real usage ────────────────────────────────────
  const baseEnv: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...MOCK_ENV };
  const run = spawnSync(
    process.execPath,
    ["--import", PRELOAD, "-e", "fetch('https://api.openai.com/v1/models').then(()=>console.log('REACHED'),(e)=>console.log('ERR '+e.message))"],
    { env: baseEnv, encoding: "utf8", timeout: 20_000 },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /ERR \[rehearsal\] BLOCKED api\.openai\.com/);
  assert.doesNotMatch(run.stdout, /REACHED/);
  assert.match(run.stderr, /\[rehearsal\] summary: .*BLOCKED 1 \{"api\.openai\.com":1\}/);

  const refused = spawnSync(process.execPath, ["--import", PRELOAD, "-e", "console.log('STARTED')"], {
    env: { ...baseEnv, DATABASE_URL: "postgres://u:p@db.example.com:5432/x" },
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.notEqual(refused.status, 0, "a non-local DATABASE_URL: the process does not start");
  assert.doesNotMatch(refused.stdout, /STARTED/);
  assert.match(refused.stderr, /refusing to start[\s\S]*DATABASE_URL must point at a LOCAL database/);

  const resend = spawnSync(process.execPath, ["--import", PRELOAD, "-e", "console.log('STARTED')"], {
    env: { ...baseEnv, RESEND_API_KEY: "re_mock" },
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.notEqual(resend.status, 0, "RESEND_API_KEY set: the process does not start");
  assert.match(resend.stderr, /RESEND_API_KEY must be UNSET/);

  console.log("rehearsal-provider-mocks: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

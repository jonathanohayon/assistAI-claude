// scripts/smoke/landing-demo.mjs (#711): the post-deploy smoke of the landing
// voice demo, run end to end against a LOCAL mock server on 127.0.0.1 (never a
// real host, never a real key), plus its pure helpers and the route's
// dry-run answer (lib/demo-session.ts).
// Run with:  npx tsx scripts/tests/smoke-landing-demo.test.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { SMOKE_DRY_RUN_HEADER, demoDryRunResponse, demoSessionResponse } from "../../lib/demo-session";
import {
  DRY_RUN_HEADER,
  checkLanding,
  checkSession,
  modelFromWebrtcUrl,
  parseArgs,
  redact,
  resultLine,
} from "../smoke/landing-demo-lib.mjs";

const SCRIPT = path.resolve(__dirname, "..", "smoke", "landing-demo.mjs");
const MOCK_SECRET = "mock-internal-secret-not-real";
const MOCK_KEY = "ek_mockMintedKeyNeverPrinted0123456789";
const MODEL = "mock-realtime-model";
const URL_BASE = "https://provider.example.test/v1/realtime/calls";

// Next types NODE_ENV as required on ProcessEnv; the children get a minimal env.
const childEnv = (e: Record<string, string>) => e as unknown as NodeJS.ProcessEnv;

type Reply = { status: number; body: string; type: string };
type Scenario = { landing: Reply; session: Reply };

const html = (withButton: boolean): Reply => ({
  status: 200,
  type: "text/html",
  body: `<html><body><section id="demo"><button type="button"${withButton ? ' data-voice-demo-button=""' : ""} aria-label="Start the call"></button></section></body></html>`,
});
const json = (status: number, body: unknown): Reply => ({ status, type: "application/json", body: JSON.stringify(body) });
const dryRun = (model: string) =>
  json(200, demoDryRunResponse({ webrtcUrl: URL_BASE, model, transport: "webrtc", apiKeyConfigured: true }));

// The mock serves whatever the scenario says and records what the script sent.
const seen: { sessionHeaders?: http.IncomingHttpHeaders } = {};
let scenario: Scenario;
const server = http.createServer((req, res) => {
  const reply = req.url === "/api/session" && req.method === "POST" ? scenario.session : scenario.landing;
  if (req.url === "/api/session") seen.sessionHeaders = req.headers;
  req.resume();
  res.writeHead(reply.status, { "Content-Type": reply.type });
  res.end(reply.body);
});

function run(base: string, extra: string[] = [], env: Record<string, string> = { INTERNAL_SECRET: MOCK_SECRET }) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, base, "--model", MODEL, "--timeout-ms", "3000", ...extra], {
      env: childEnv({ PATH: process.env.PATH ?? "", ...env }),
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => resolve({ code, out, err }));
  });
}

async function main() {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Pass: button present, dry run with the expected model → two ok lines, exit 0,
  // and the request carried the dry-run header and the secret.
  {
    scenario = { landing: html(true), session: dryRun(MODEL) };
    const r = await run(base);
    assert.equal(r.code, 0, r.out + r.err);
    const lines = r.out.trim().split("\n");
    assert.equal(lines.length, 2);
    assert.match(lines[0], /^ok landing /);
    assert.match(lines[1], new RegExp(`^ok session model ${MODEL} `));
    assert.equal(seen.sessionHeaders?.[DRY_RUN_HEADER], "1");
    assert.equal(seen.sessionHeaders?.["x-internal-secret"], MOCK_SECRET);
    assert.doesNotMatch(r.out + r.err, new RegExp(MOCK_SECRET));
  }

  // Button missing → fail landing, exit 1 (session still checked and ok).
  {
    scenario = { landing: html(false), session: dryRun(MODEL) };
    const r = await run(base);
    assert.equal(r.code, 1);
    assert.match(r.out, /^fail landing demo button marker data-voice-demo-button not in the served HTML$/m);
    assert.match(r.out, /^ok session /m);
  }

  // Wrong model → fail session naming both ids.
  {
    scenario = { landing: html(true), session: dryRun("other-model") };
    const r = await run(base);
    assert.equal(r.code, 1);
    assert.match(r.out, /^ok landing /m);
    assert.match(r.out, new RegExp(`^fail session model other-model in webrtc_url, expected ${MODEL}$`, "m"));
  }

  // 500 on both → two fail lines, exit 1.
  {
    scenario = { landing: { status: 500, type: "text/plain", body: "boom" }, session: json(500, { error: "internal" }) };
    const r = await run(base);
    assert.equal(r.code, 1);
    assert.match(r.out, /^fail landing GET \/ answered 500$/m);
    assert.match(r.out, /^fail session POST \/api\/session answered 500$/m);
  }

  // A real minted answer (a deploy without the dry-run mode) → fail, and the
  // key is never printed, though the model in it is the expected one.
  {
    const minted = demoSessionResponse(
      { value: MOCK_KEY, expires_at: 1900000000 },
      { webrtcUrl: URL_BASE, model: MODEL, transport: "webrtc" },
    );
    scenario = { landing: html(true), session: json(200, { ...minted, client_secret: { value: MOCK_KEY } }) };
    const r = await run(base);
    assert.equal(r.code, 1);
    assert.match(r.out, /^fail session answer carries a client secret/m);
    assert.ok(!(r.out + r.err).includes(MOCK_KEY), "the minted key reached the output");
    assert.ok(!(r.out + r.err).includes("ek_mock"), "a key prefix reached the output");
  }

  // Usage: no base URL → exit 2 and no request; no secret → exit 2.
  {
    const noBase = await new Promise<number | null>((resolve) => {
      const c = spawn(process.execPath, [SCRIPT, "--model", MODEL], { env: childEnv({ INTERNAL_SECRET: MOCK_SECRET }) });
      c.on("close", resolve);
    });
    assert.equal(noBase, 2);
    const noSecret = await run(base, [], {});
    assert.equal(noSecret.code, 2);
    assert.match(noSecret.err, /INTERNAL_SECRET not set/);
  }

  // Timeout per request: a server that never answers → both checks fail on time.
  {
    const hang = http.createServer(() => {});
    await new Promise<void>((r) => hang.listen(0, "127.0.0.1", r));
    const hbase = `http://127.0.0.1:${(hang.address() as AddressInfo).port}`;
    const started = Date.now();
    const r = await new Promise<{ code: number | null; out: string }>((resolve) => {
      const c = spawn(process.execPath, [SCRIPT, hbase, "--model", MODEL, "--timeout-ms", "300"], {
        env: childEnv({ INTERNAL_SECRET: MOCK_SECRET }),
      });
      let out = "";
      c.stdout.on("data", (d) => (out += d));
      c.on("close", (code) => resolve({ code, out }));
    });
    hang.closeAllConnections();
    hang.close();
    assert.equal(r.code, 1);
    assert.match(r.out, /^fail landing request failed: timeout after 300 ms$/m);
    assert.match(r.out, /^fail session request failed: timeout after 300 ms$/m);
    assert.ok(Date.now() - started < 5000);
  }

  server.close();
}

// Pure helpers.
assert.equal(checkLanding(200, "<button data-voice-demo-button></button>"), null);
assert.match(checkLanding(404, "") ?? "", /answered 404/);
assert.equal(modelFromWebrtcUrl(`${URL_BASE}?model=a%20b`), "a b");
assert.equal(modelFromWebrtcUrl("not a url"), null);
assert.equal(modelFromWebrtcUrl(undefined), null);
assert.equal(checkSession(200, { dry_run: true, api_key_configured: true, webrtc_url: `${URL_BASE}?model=${MODEL}` }, MODEL), null);
assert.match(checkSession(200, { dry_run: true, api_key_configured: false, webrtc_url: `${URL_BASE}?model=${MODEL}` }, MODEL) ?? "", /key not configured/);
assert.match(checkSession(200, { dry_run: true, api_key_configured: true, webrtc_url: URL_BASE }, MODEL) ?? "", /no model/);
assert.match(checkSession(200, null, MODEL) ?? "", /not JSON/);
// redact: key-like fields and key-shaped strings go; the model ids and the boolean stay.
{
  const red = redact({
    value: MOCK_KEY,
    client_secret: { value: MOCK_KEY },
    note: `got ${MOCK_KEY} and sk-proj-abcdef123456`,
    webrtc_url: `${URL_BASE}?model=gpt-4o-realtime-preview-2024-12-17`,
    api_key_configured: true,
  });
  assert.doesNotMatch(JSON.stringify(red), /ek_mock|sk-proj/);
  assert.equal(red.api_key_configured, true);
  assert.match(red.webrtc_url, /gpt-4o-realtime-preview-2024-12-17/);
}
assert.equal(resultLine("session", false, `leak ${MOCK_KEY}`), "fail session leak [redacted]");
assert.equal(resultLine("landing", true, ""), "ok landing");
// parseArgs: base required, trailing slash trimmed, no default host.
assert.throws(() => parseArgs(["--model", "m"], { INTERNAL_SECRET: "x" }), /missing BASE URL/);
assert.throws(() => parseArgs(["example.test", "--model", "m"], { INTERNAL_SECRET: "x" }), /must start with http/);
assert.throws(() => parseArgs(["http://127.0.0.1:1"], { INTERNAL_SECRET: "x" }), /missing --model/);
assert.equal(parseArgs(["http://127.0.0.1:1//", "--model", "m"], { INTERNAL_SECRET: "x" }).base, "http://127.0.0.1:1");

// The route's dry-run answer: the same URL formula as a real demo session,
// and no token field at all.
{
  const dry = demoDryRunResponse({ webrtcUrl: URL_BASE, model: "m 2", transport: "webrtc", apiKeyConfigured: false });
  assert.deepEqual(Object.keys(dry).sort(), ["api_key_configured", "dry_run", "transport", "webrtc_url"]);
  const real = demoSessionResponse({ value: "ek_x" }, { webrtcUrl: URL_BASE, model: "m 2", transport: "webrtc" });
  assert.equal(dry.webrtc_url, real?.webrtc_url);
  assert.equal(SMOKE_DRY_RUN_HEADER, DRY_RUN_HEADER);
}

main().then(
  () => console.log("smoke-landing-demo: ok"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

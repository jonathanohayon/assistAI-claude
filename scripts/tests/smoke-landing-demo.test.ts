// scripts/smoke/landing-demo.mjs (#711): the post-deploy smoke of the landing
// voice demo, run end to end against a LOCAL mock server on 127.0.0.1 (never a
// real host, never a real key), plus its pure helpers.
// Run with:  npx tsx scripts/tests/smoke-landing-demo.test.ts
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import {
  DRY_RUN_PATH,
  MODEL_SHAPE,
  checkLanding,
  checkSession,
  parseArgs,
  redact,
  resultLine,
} from "../smoke/landing-demo-lib.mjs";

const SCRIPT = path.resolve(__dirname, "..", "smoke", "landing-demo.mjs");
const MOCK_KEY = "ek_mockMintedKeyNeverPrinted0123456789";
const MODEL = "mock-realtime-model-2";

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

// The mock serves whatever the scenario says and records what the script sent.
const seen: { sessionUrl?: string; sessionMethod?: string; sessionHeaders?: http.IncomingHttpHeaders } = {};
let scenario: Scenario;
const server = http.createServer((req, res) => {
  const isSession = (req.url ?? "").startsWith("/api/session");
  if (isSession) Object.assign(seen, { sessionUrl: req.url, sessionMethod: req.method, sessionHeaders: req.headers });
  const reply = isSession ? scenario.session : scenario.landing;
  req.resume();
  res.writeHead(reply.status, { "Content-Type": reply.type });
  res.end(reply.body);
});

function run(args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { env: childEnv({ PATH: process.env.PATH ?? "" }) });
    let out = "";
    let err = "";
    child.stdout.on("data", (d: Buffer) => (out += d));
    child.stderr.on("data", (d: Buffer) => (err += d));
    child.on("close", (code: number | null) => resolve({ code, out, err }));
  });
}

async function main() {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const go = () => run([base, "--timeout-ms", "3000"]);

  // Pass: button present, dry answer { ok, model } → two ok lines, exit 0; the
  // probe was POST /api/session?dry=1 and carried no secret header.
  {
    scenario = { landing: html(true), session: json(200, { ok: true, model: MODEL }) };
    const r = await go();
    assert.equal(r.code, 0, r.out + r.err);
    const lines = r.out.trim().split("\n");
    assert.equal(lines.length, 2);
    assert.equal(lines[0], "ok landing data-voice-demo-button present");
    assert.equal(lines[1], `ok session model ${MODEL} (dry, no key minted)`);
    assert.equal(seen.sessionUrl, DRY_RUN_PATH);
    assert.equal(seen.sessionMethod, "POST");
    assert.equal(seen.sessionHeaders?.["x-internal-secret"], undefined);
  }

  // Button missing → fail landing, exit 1 (session still checked and ok).
  {
    scenario = { landing: html(false), session: json(200, { ok: true, model: MODEL }) };
    const r = await go();
    assert.equal(r.code, 1);
    assert.match(r.out, /^fail landing demo button marker data-voice-demo-button not in the served HTML$/m);
    assert.match(r.out, /^ok session /m);
  }

  // Empty model, a model not shaped like an id, an extra key → fail session.
  for (const [body, why] of [
    [{ ok: true, model: "" }, /model is empty/],
    [{ ok: true, model: "gpt realtime?x=1" }, /not a model id/],
    [{ ok: true, model: MODEL, webrtc_url: "https://x.test" }, /keys are not exactly ok,model/],
    [{ ok: false, model: MODEL }, /ok is not true/],
  ] as const) {
    scenario = { landing: html(true), session: json(200, body) };
    const r = await go();
    assert.equal(r.code, 1, JSON.stringify(body));
    assert.match(r.out, new RegExp(`^fail session .*${why.source}`, "m"));
  }

  // 500 on both → two fail lines, exit 1.
  {
    scenario = { landing: { status: 500, type: "text/plain", body: "boom" }, session: json(500, { error: "internal" }) };
    const r = await go();
    assert.equal(r.code, 1);
    assert.match(r.out, /^fail landing GET \/ answered 500$/m);
    assert.match(r.out, /^fail session POST \/api\/session\?dry=1 answered 500$/m);
  }

  // A minted answer (a deploy without ?dry=1) → fail, and the key is never printed.
  {
    scenario = {
      landing: html(true),
      session: json(200, { value: MOCK_KEY, client_secret: { value: MOCK_KEY }, ok: true, model: MODEL }),
    };
    const r = await go();
    assert.equal(r.code, 1);
    assert.match(r.out, /^fail session answer carries a client secret/m);
    assert.ok(!(r.out + r.err).includes(MOCK_KEY), "the minted key reached the output");
    assert.ok(!(r.out + r.err).includes("ek_mock"), "a key prefix reached the output");
  }

  // Usage: no base URL → exit 2.
  {
    const r = await run(["--timeout-ms", "300"]);
    assert.equal(r.code, 2);
    assert.match(r.err, /missing BASE URL/);
  }

  // Timeout per request: a server that never answers → both checks fail on time.
  {
    const hang = http.createServer(() => {});
    await new Promise<void>((r) => hang.listen(0, "127.0.0.1", r));
    const started = Date.now();
    const r = await run([`http://127.0.0.1:${(hang.address() as AddressInfo).port}`, "--timeout-ms", "300"]);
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
assert.equal(checkSession(200, { ok: true, model: "gpt-4o-realtime-preview-2024-12-17" }), null);
assert.match(checkSession(200, null) ?? "", /not a JSON object/);
assert.match(checkSession(200, [1]) ?? "", /not a JSON object/);
assert.ok(MODEL_SHAPE.test("gpt-realtime-2"));
assert.ok(!MODEL_SHAPE.test("a/b") && !MODEL_SHAPE.test("a b") && !MODEL_SHAPE.test("-x"));
{
  const red = redact({
    value: MOCK_KEY,
    client_secret: { value: MOCK_KEY },
    note: `got ${MOCK_KEY} and sk-proj-abcdef123456`,
    model: "gpt-4o-realtime-preview-2024-12-17",
  });
  assert.doesNotMatch(JSON.stringify(red), /ek_mock|sk-proj/);
  assert.equal(red.model, "gpt-4o-realtime-preview-2024-12-17");
}
assert.equal(resultLine("session", false, `leak ${MOCK_KEY}`), "fail session leak [redacted]");
assert.equal(resultLine("landing", true, ""), "ok landing");
assert.throws(() => parseArgs([]), /missing BASE URL/);
assert.throws(() => parseArgs(["example.test"]), /must start with http/);
assert.throws(() => parseArgs(["http://127.0.0.1:1", "--model", "m"]), /unknown argument --model/);
assert.equal(parseArgs(["http://127.0.0.1:1//"]).base, "http://127.0.0.1:1");

main().then(
  () => console.log("smoke-landing-demo: ok"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

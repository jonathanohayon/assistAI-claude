// The WebKit browser run's LOCAL HTTPS origin (scripts/lib/browser-origin.mjs,
// scripts/lib/browser-tls.mjs): the origin / next start args / context TLS
// options per engine, the per-run cert (made in the run's dir, removed with
// it), the TLS front (a request through it reaches a stub http server), and
// the guard that no cert / key is tracked by git. Each check has a mutant
// that turns it RED. No DB, no browser, no build.
// Run with:  npx tsx scripts/tests/browser-https.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";

import { INTERNAL_HOST, appOrigin, contextTlsOptions, nextStartArgs } from "../lib/browser-origin.mjs";
import { forwardedHeaders, freePort, generateLocalCert, httpsStatus, startTlsFront, TLS_HOSTS } from "../lib/browser-tls.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");

async function main() {
  // ── 1. The origin and next start's args, per engine ────────────────────
  // Chromium: the exact strings the runner used before this change.
  const chromiumUnchanged = (origin: (e: string, p: number) => string, args: (e: string, p: number, i?: number) => string[]) =>
    origin("chromium", 45989) === "http://localhost:45989" && JSON.stringify(args("chromium", 45989, 0)) === JSON.stringify(["start", "-p", "45989"]);
  assert.ok(chromiumUnchanged(appOrigin, nextStartArgs), "chromium: http://localhost:<port>, next start -p <port> (as before)");
  assert.ok(!chromiumUnchanged((e, p) => `https://localhost:${p}`, nextStartArgs), "mutant: a chromium https origin is RED");
  assert.ok(!chromiumUnchanged(appOrigin, (e, p) => ["start", "-p", String(p), "-H", "127.0.0.1"]), "mutant: changed chromium next start args are RED");
  assert.equal(appOrigin("webkit", 45989), "https://localhost:45989");
  assert.deepEqual(nextStartArgs("webkit", 45989, 51234), ["start", "-p", "51234", "-H", "localhost"]);
  // The internal host is ONE name for next start's -H, the TLS front's target and the readiness probe:
  // Next keeps proxy.ts's vox rewrite internal only when its own origin's hostname matches request.url's
  // (« localhost »); -H 127.0.0.1 made vox answer 500 on WebKit (15/12). Never 0.0.0.0 (loopback only).
  assert.equal(INTERNAL_HOST, "localhost", "the internal host is localhost");
  assert.ok(!["0.0.0.0", "::", ""].includes(nextStartArgs("webkit", 45989, 51234)[4]), "next start never binds every interface");
  const runnerSrc = read("scripts/run-browser-suites.mjs");
  assert.ok(/targetHost:\s*INTERNAL_HOST/.test(runnerSrc) &&/http:\/\/\$\{INTERNAL_HOST\}:\$\{httpsRun\.internalPort\}/.test(runnerSrc), "the front and the readiness probe reach next start by INTERNAL_HOST");
  assert.throws(() => nextStartArgs("webkit", 45989, 0), /internal port/);
  // The vox origin the suites derive from BASE (93: new URL(BASE()); hostname = vox.localhost) keeps the scheme.
  const vox = (base: string) => {
    const u = new URL(base);
    u.hostname = "vox.localhost";
    return u.origin;
  };
  assert.equal(vox(appOrigin("webkit", 45989)), "https://vox.localhost:45989");
  assert.equal(vox(appOrigin("chromium", 45989)), "http://vox.localhost:45989");
  console.log("ok: chromium origin / next start args unchanged (mutants RED); webkit = https://localhost:<port> + https://vox.localhost:<port>, next start on an internal loopback port");

  // ── 2. The runner: base from appOrigin, appEnv byte-identical ─────────
  const runner = read("scripts/run-browser-suites.mjs");
  assert.match(runner, /base = appOrigin\(opts\.engine, opts\.port\);/, "the standalone base comes from appOrigin");
  assert.ok(!/`http:\/\/localhost:\$\{opts\.port\}`/.test(runner), "no second hand-built http://localhost:${opts.port}");
  assert.match(runner, /nextStartArgs\(opts\.engine, opts\.port, httpsRun\.internalPort\)/, "next start's args come from nextStartArgs");
  // appEnv is engine-agnostic and unchanged: AUTH_URL = base (http on Chromium, as before; https on WebKit).
  const APP_ENV_BEFORE = `function appEnv(base, databaseUrl) {
  return {
    NODE_ENV: "production",
    DATABASE_URL: databaseUrl,
    AUTH_SECRET: authSecret,
    AUTH_TRUST_HOST: "true",
    AUTH_URL: base,
`;
  const appEnvUnchanged = (src: string) => src.includes(APP_ENV_BEFORE) && !/function appEnv[\s\S]{0,600}?opts\.engine/.test(src.slice(src.indexOf("function appEnv"), src.indexOf("async function startServer")));
  assert.ok(appEnvUnchanged(runner), "appEnv is byte-identical to before (AUTH_URL: base) and has no engine branch");
  assert.ok(!appEnvUnchanged(runner.replace("AUTH_URL: base,", 'AUTH_URL: base.replace("https:", "http:"),')), "mutant: an edited AUTH_URL is RED");
  console.log("ok: runner base = appOrigin(engine, port); appEnv byte-identical (AUTH_URL = base; mutant RED)");

  // ── 3. ignoreHTTPSErrors: WebKit on https only ─────────────────────────
  const scoped = (f: (e: string, b: string) => Record<string, unknown>) =>
    !("ignoreHTTPSErrors" in f("chromium", "http://localhost:1")) &&
    !("ignoreHTTPSErrors" in f("chromium", "https://localhost:1")) &&
    !("ignoreHTTPSErrors" in f("webkit", "http://localhost:1")) &&
    f("webkit", "https://localhost:1").ignoreHTTPSErrors === true;
  assert.ok(scoped(contextTlsOptions), "chromium → absent; webkit + http → absent; webkit + https → true");
  assert.ok(!scoped(() => ({ ignoreHTTPSErrors: true })), "mutant: ignoreHTTPSErrors everywhere is RED");
  assert.ok(!scoped(() => ({})), "mutant: ignoreHTTPSErrors nowhere is RED");
  // The ONE context creation spreads it; no other file sets the option by hand.
  const helpers = read("scripts/tests/browser/helpers.ts");
  assert.equal((helpers.match(/\.newContext\(/g) ?? []).length, 1, "one context creation in helpers.ts");
  assert.match(helpers, /\.\.\.contextTlsOptions\(ENGINE, BASE\(\)\),\n {2}\}\);/, "newSession's context spreads contextTlsOptions(ENGINE, BASE())");
  const browserDir = path.join(ROOT, "scripts", "tests", "browser");
  const handSet = (files: Array<[string, string]>) => files.filter(([, src]) => /ignoreHTTPSErrors\s*:/.test(src)).map(([f]) => f);
  const harnessFiles: Array<[string, string]> = [
    ...spawnSync("git", ["ls-files", "scripts/tests/browser"], { cwd: ROOT, encoding: "utf8" }).stdout.split("\n").filter((f) => f.endsWith(".ts")).map((f): [string, string] => [f, read(f)]),
    ["scripts/run-browser-suites.mjs", runner],
  ];
  assert.ok(harnessFiles.length > 5 && existsSync(browserDir), "the harness files are read");
  assert.deepEqual(handSet(harnessFiles), [], "no browser harness file sets ignoreHTTPSErrors by hand");
  assert.deepEqual(handSet([...harnessFiles, ["planted.ts", "b.newContext({ ignoreHTTPSErrors: true })"]]), ["planted.ts"], "mutant: a hand-set ignoreHTTPSErrors is RED");
  console.log("ok: ignoreHTTPSErrors only for webkit + https (mutants RED); newSession is the one context, no hand-set option anywhere (planted one RED)");

  // ── 4. The per-run cert: made in the run dir, removed with it ─────────
  const runDir = mkdtempSync(path.join(os.tmpdir(), "browser-run-test-"));
  try {
    const c = generateLocalCert(runDir);
    const inRunDir = (p: string) => path.resolve(p).startsWith(path.resolve(runDir) + path.sep);
    assert.ok(inRunDir(c.keyPath) && inRunDir(c.certPath), "key and cert are inside the run dir");
    assert.ok(!inRunDir(path.join(ROOT, "localhost.key")), "mutant: a path outside the run dir is RED");
    assert.equal(statSync(c.dir).mode & 0o777, 0o700, "tls dir mode 700");
    assert.equal(statSync(c.keyPath).mode & 0o777, 0o600, "key mode 600");
    assert.equal(statSync(c.certPath).mode & 0o777, 0o600, "cert mode 600");
    const x = spawnSync("openssl", ["x509", "-in", c.certPath, "-noout", "-ext", "subjectAltName"], { encoding: "utf8" });
    for (const h of TLS_HOSTS) assert.match(x.stdout, new RegExp(`DNS:${h.replace(".", "\\.")}(,|\\s|$)`), `the cert names ${h}`);
    assert.match(x.stdout, /IP Address:127\.0\.0\.1/);
    assert.throws(() => generateLocalCert(path.join(runDir, "absent"), { openssl: "/nonexistent/openssl" }), /STOP: openssl is not installed/, "no openssl → a plain sentence");

    // ── 5. The TLS front: a request through it reaches a stub http server ─
    const stub = http.createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        res.setHeader("set-cookie", ["a=1; Path=/; Secure", "b=2; Path=/; Secure"]);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ host: req.headers.host, proto: req.headers["x-forwarded-proto"], method: req.method, url: req.url, body }));
      });
    });
    // Upgraded sockets leave the server's books: kept here to be destroyed before close().
    const upgradedSockets: import("node:stream").Duplex[] = [];
    stub.on("upgrade", (req, socket) => {
      upgradedSockets.push(socket);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nx-seen-host: ${req.headers.host}\r\n\r\n`);
      socket.on("data", (d) => socket.write(`echo:${d}`));
    });
    await new Promise<void>((r) => stub.listen(0, "127.0.0.1", () => r()));
    const stubPort = (stub.address() as { port: number }).port;
    const frontPort = await freePort();
    const front = await startTlsFront({ port: frontPort, key: c.key, cert: c.cert, targetPort: stubPort });
    try {
      const post = await new Promise<{ status: number; cookies: string[]; json: Record<string, string> }>((resolve, reject) => {
        const req = https.request(
          { host: "127.0.0.1", port: frontPort, servername: "vox.localhost", method: "POST", path: "/fr/x?y=1", ca: c.cert, headers: { host: `vox.localhost:${frontPort}`, "x-forwarded-proto": "http" } },
          (res) => {
            let s = "";
            res.on("data", (d) => (s += d));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, cookies: res.headers["set-cookie"] ?? [], json: JSON.parse(s) }));
          },
        );
        req.on("error", reject);
        req.write("part-1|");
        req.end("part-2");
      });
      assert.equal(post.status, 200);
      assert.deepEqual(post.json, { host: `vox.localhost:${frontPort}`, proto: "https", method: "POST", url: "/fr/x?y=1", body: "part-1|part-2" }, "Host kept, X-Forwarded-Proto = https, method / path / body through");
      assert.deepEqual(post.cookies, ["a=1; Path=/; Secure", "b=2; Path=/; Secure"], "both Set-Cookie lines kept apart");
      assert.equal(await httpsStatus({ port: frontPort, path: "/", ca: c.cert }), 200, "localhost verifies against the run's cert");
      // Mutant: another cert as the CA → the verified request fails (the check is not blind).
      const other = generateLocalCert(path.join(runDir, "other"));
      assert.equal(await httpsStatus({ port: frontPort, path: "/", ca: other.cert }), 0, "mutant: a foreign CA is RED (TLS is verified)");
      // WebSocket-style upgrade through the front: raw bytes both ways.
      const upgraded = await new Promise<string>((resolve, reject) => {
        const s = tls.connect({ host: "127.0.0.1", port: frontPort, servername: "localhost", ca: c.cert }, () => {
          s.write(`GET /ws HTTP/1.1\r\nhost: localhost:${frontPort}\r\nupgrade: websocket\r\nconnection: Upgrade\r\n\r\n`);
        });
        let got = "";
        s.on("data", (d) => {
          got += d;
          if (got.includes("\r\n\r\n") && !got.includes("echo:")) s.write("ping");
          if (got.includes("echo:ping")) {
            s.end();
            resolve(got);
          }
        });
        s.on("error", reject);
      });
      assert.match(upgraded, /^HTTP\/1\.1 101/);
      assert.match(upgraded, new RegExp(`x-seen-host: localhost:${frontPort}`));
      // Presence: the target gone → 502 through the front, not a hang.
      await new Promise<void>((r) => {
        stub.close(() => r());
        stub.closeAllConnections();
        for (const u of upgradedSockets) u.destroy();
      });
      assert.equal(await httpsStatus({ port: frontPort, path: "/", ca: c.cert }), 502, "a dead target → 502 from the front");
    } finally {
      front.close();
      stub.close();
    }
    console.log("ok: per-run cert in the run dir (700 / 600, names localhost + vox.localhost); TLS front: POST streamed to a stub, Host kept, proto https, 2 Set-Cookie, upgrade piped, verified TLS (foreign CA RED), dead target 502");
  } finally {
    rmSync(runDir, { recursive: true, force: true });
  }
  assert.ok(!existsSync(runDir), "the cert is gone with the run dir");
  // The runner removes RUN_DIR (which holds tls/) on every exit path.
  assert.match(runner, /generateLocalCert\(RUN_DIR\)/, "the runner makes the cert in RUN_DIR");
  assert.match(runner, /function cleanupSync\(\)[\s\S]*?rmSync\(RUN_DIR, \{ recursive: true, force: true \}\)/, "cleanupSync removes RUN_DIR");
  console.log("ok: the cert is removed with the run dir (runner: generateLocalCert(RUN_DIR), cleanupSync rm RUN_DIR)");

  // ── 6. Guard: no cert / key tracked by git; the run dir is ignored ─────
  const trackedCerts = (cwd: string) =>
    spawnSync("git", ["ls-files"], { cwd, encoding: "utf8" }).stdout.split("\n").filter((f) => /\.(pem|key|crt)$/i.test(f));
  assert.deepEqual(trackedCerts(ROOT), [], "no *.pem / *.key / *.crt tracked");
  const repo = mkdtempSync(path.join(os.tmpdir(), "cert-guard-"));
  try {
    spawnSync("git", ["init", "-q"], { cwd: repo });
    writeFileSync(path.join(repo, "planted.crt"), "-----BEGIN CERTIFICATE-----\n");
    spawnSync("git", ["add", "planted.crt"], { cwd: repo });
    assert.deepEqual(trackedCerts(repo), ["planted.crt"], "mutant: a planted tracked cert is RED");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
  const ignored = (p: string) => spawnSync("git", ["check-ignore", "-q", "--no-index", p], { cwd: ROOT }).status === 0;
  assert.ok(ignored(".tmp/browser-run-12345/tls/localhost.key") && ignored(".tmp/browser-run-12345/tls/localhost.crt"), ".gitignore covers the run dir's cert");
  assert.ok(!ignored("scripts/browser-run-12345/tls/localhost.key"), "mutant: a path outside .tmp is not ignored (the sensor sees it)");
  assert.deepEqual(Object.keys(forwardedHeaders({ host: "h" })).sort(), ["host", "x-forwarded-proto"]);
  console.log("ok: no cert / key tracked by git (planted one RED); .tmp/browser-run-<pid>/tls is git-ignored (an outside path is not)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

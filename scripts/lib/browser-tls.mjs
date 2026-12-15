// The WebKit browser run's local HTTPS origin (why: scripts/lib/browser-origin.mjs).
//
// `next start` cannot serve HTTPS (its --experimental-https flags exist for
// `next dev` only: node_modules/next/dist/docs/01-app/03-api-reference/06-cli/
// next.md), so the harness puts a tiny TLS front on the run's port: it
// terminates TLS with a PER-RUN self-signed cert and forwards every request,
// streamed, to `next start` on an internal loopback port, Host header kept,
// X-Forwarded-Proto set to https (what prod's edge sends). WebSocket upgrades
// are forwarded as raw byte pipes.
//
// The cert and its key are generated with openssl into the run's own temp
// dir (.tmp/browser-run-<pid>/tls/, git-ignored, mode 700), removed with that
// dir on every exit path, and never printed. Pinned by
// scripts/tests/browser-https.test.ts.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";

/** The names the cert covers: the run's hosts (localhost + the SITE_HOSTS the runner sets). */
export const TLS_HOSTS = ["localhost", "vox.localhost"];

/**
 * Generates a self-signed cert for TLS_HOSTS (+ 127.0.0.1, ::1) into
 * <dir>/tls/ (created mode 700; key and cert mode 600). Returns their paths
 * and contents. openssl's output is never printed; missing openssl throws a
 * plain sentence.
 */
export function generateLocalCert(dir, { openssl = "openssl" } = {}) {
  const tlsDir = path.join(dir, "tls");
  mkdirSync(tlsDir, { recursive: true, mode: 0o700 });
  chmodSync(tlsDir, 0o700);
  const keyPath = path.join(tlsDir, "localhost.key");
  const certPath = path.join(tlsDir, "localhost.crt");
  const san = [...TLS_HOSTS.map((h) => `DNS:${h}`), "IP:127.0.0.1", "IP:::1"].join(",");
  const r = spawnSync(
    openssl,
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1", "-subj", "/CN=localhost", "-addext", `subjectAltName=${san}`, "-keyout", keyPath, "-out", certPath],
    { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" },
  );
  if (r.error && r.error.code === "ENOENT") {
    throw new Error("STOP: openssl is not installed (it makes the WebKit run's local HTTPS cert); install it or run on Chromium. Nothing was started.");
  }
  if (r.status !== 0) throw new Error(`openssl could not make the local HTTPS cert (exit ${r.status}): ${(r.stderr ?? "").trim().split("\n").pop()}`);
  chmodSync(keyPath, 0o600);
  chmodSync(certPath, 0o600);
  return { dir: tlsDir, keyPath, certPath, key: readFileSync(keyPath), cert: readFileSync(certPath) };
}

/** A free TCP port on 127.0.0.1 (asked of the OS, then released). */
export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** The request headers sent on to the app: the client's, Host kept, X-Forwarded-Proto = https. */
export function forwardedHeaders(headers) {
  return { ...headers, "x-forwarded-proto": "https" };
}

/**
 * Starts the TLS front: https on `port` (each of `hosts`), forwarding to
 * http://<targetHost>:<targetPort>. Resolves to { close() } once listening.
 * ::1 is optional (a machine without IPv6 still gets 127.0.0.1).
 */
export async function startTlsFront({ port, key, cert, targetPort, targetHost = "127.0.0.1", hosts = ["127.0.0.1", "::1"] }) {
  const onRequest = (req, res) => {
    const up = http.request({ host: targetHost, port: targetPort, method: req.method, path: req.url, headers: forwardedHeaders(req.headers) }, (upRes) => {
      // rawHeaders: every header as sent (several Set-Cookie lines kept apart).
      res.writeHead(upRes.statusCode ?? 502, upRes.statusMessage, upRes.rawHeaders);
      upRes.pipe(res);
    });
    up.on("error", (e) => {
      if (!res.headersSent) {
        res.writeHead(502, { "content-type": "text/plain" });
        res.end(`TLS front: the app on ${targetHost}:${targetPort} did not answer (${e.code ?? e.message})`);
      } else res.destroy(e);
    });
    req.on("aborted", () => up.destroy());
    req.pipe(up);
  };
  const onUpgrade = (req, socket, head) => {
    const up = net.connect(targetPort, targetHost, () => {
      const h = forwardedHeaders(req.headers);
      let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
      for (const [k, v] of Object.entries(h)) for (const one of Array.isArray(v) ? v : [v]) raw += `${k}: ${one}\r\n`;
      up.write(raw + "\r\n");
      if (head?.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  };
  const servers = [];
  for (const host of hosts) {
    const s = https.createServer({ key, cert }, onRequest);
    s.on("upgrade", onUpgrade);
    const ok = await new Promise((resolve, reject) => {
      s.once("error", (e) => (host === "::1" && (e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT") ? resolve(false) : reject(e)));
      s.listen(port, host, () => resolve(true));
    });
    if (ok) servers.push(s);
  }
  return {
    servers,
    close() {
      for (const s of servers) {
        s.close();
        s.closeAllConnections?.();
      }
    },
  };
}

/**
 * GET <path> on https://<servername>:<port> through 127.0.0.1, VERIFYING the
 * TLS against `ca` (the run's own cert: no verification is switched off).
 * Resolves to the status code, or 0 when nothing answered.
 */
export function httpsStatus({ port, servername = "localhost", path: p = "/", ca, timeoutMs = 10_000 }) {
  return new Promise((resolve) => {
    const req = https.request({ host: "127.0.0.1", port, servername, path: p, method: "GET", ca, headers: { host: `${servername}:${port}` }, timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve(0));
    req.end();
  });
}

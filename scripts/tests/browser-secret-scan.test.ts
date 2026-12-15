// Guards the browser run's secret scan (scripts/lib/browser-secret-scan.mjs):
// the run's AUTH_SECRET must never appear in its output or logs.
//   1. presence control: a planted copy of a mock secret, in each form (the
//      value, upper case, base64 / base64url of the text and of the raw
//      bytes, inside a longer line), is flagged;
//   2. a clean text, an empty secret and a different secret → no hit, and a
//      hit names the form, never the value;
//   3. the runner wires it: the suites' output is piped through the scanned
//      streams, the logs are scanned, a hit fails the run.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { secretForms, secretLeaks } from "../lib/browser-secret-scan.mjs";

const root = path.resolve(__dirname, "..", "..");
// A mock secret generated for this test only, shaped like the runner's (32 random bytes, hex).
const secret = randomBytes(32).toString("hex");
const raw = Buffer.from(secret, "hex");

// ── 1. Presence: each planted form is flagged ───────────────────────────
const planted: [string, string][] = [
  ["the value", `ok: something AUTH_SECRET=${secret} done`],
  ["upper case", `log line ${secret.toUpperCase()}\n`],
  ["base64 of the text", `x ${Buffer.from(secret).toString("base64")} y`],
  ["base64url of the text", Buffer.from(secret).toString("base64url")],
  ["base64 of the raw bytes", `{"k":"${raw.toString("base64")}"}`],
  ["base64url of the raw bytes", `cookie=${raw.toString("base64url")};`],
];
for (const [what, text] of planted) {
  const hits = secretLeaks(text, secret);
  assert.ok(hits.length > 0, `a planted copy (${what}) must be flagged`);
  for (const h of hits) assert.ok(!h.includes(secret) && !h.includes(raw.toString("base64")), "a hit names the form, never the value");
}
// Membership, never a count: a random secret's base64 and base64url can be
// equal (no + or /), and equal forms collapse.
const forms = secretForms(secret);
for (const f of [secret, secret.toUpperCase(), Buffer.from(secret).toString("base64url"), raw.toString("base64url"), raw.toString("base64").replace(/=+$/, "")]) {
  assert.ok(forms.includes(f), "each form is scanned for");
}
// A fixed secret whose raw base64 has + and /: base64 and base64url both kept.
const plusSlash = Buffer.from([0xfb, 0xff, 0xbf].concat(Array(29).fill(0x11))).toString("hex");
const raw2 = Buffer.from(plusSlash, "hex");
assert.ok(/[+/]/.test(raw2.toString("base64")));
assert.ok(secretLeaks(`x${raw2.toString("base64")}x`, plusSlash).length > 0 && secretLeaks(`x${raw2.toString("base64url")}x`, plusSlash).length > 0);
console.log(`ok: presence: a planted copy of the secret is flagged in each of ${planted.length} forms; hits name the form, not the value`);

// ── 2. No false hit ──────────────────────────────────────────────────────
const clean = "ok: sensors: the real sign-in's cookie decodes with the run's secret (exp = now + 3598s)\nseed: 20 mock accounts";
assert.deepEqual(secretLeaks(clean, secret), []);
assert.deepEqual(secretLeaks(`AUTH_SECRET=${randomBytes(32).toString("hex")}`, secret), [], "another secret is not this one");
assert.deepEqual(secretLeaks(`x ${secret} y`, ""), [], "no secret (base-url run without the file) → nothing to scan");
assert.deepEqual(secretLeaks("", secret), []);
console.log("ok: a clean text, another secret, an empty secret or text → no hit");

// ── 3. The runner wires it ───────────────────────────────────────────────
const runner = readFileSync(path.join(root, "scripts", "run-browser-suites.mjs"), "utf8");
assert.match(runner, /import \{ secretLeaks \} from "\.\/lib\/browser-secret-scan\.mjs"/);
assert.match(runner, /stdio: \["ignore", "pipe", "pipe"\]/, "the suites' output is piped through the scanned streams");
assert.ok(!/stdio: "inherit"/.test(runner), "no suite output bypasses the scan");
assert.match(runner, /"server\.log", "build\.log", "migrate\.log", "seed\.log"/, "the run's logs are scanned");
assert.match(runner, /"server-app-shell\.log", "build-app-shell\.log"/, "the --app-shell copy's logs are scanned too");
assert.match(runner, /if \(leaked\) failed\+\+/, "a hit fails the run");
console.log("ok: the runner pipes every suite through the scanned streams, scans its logs, and fails on a hit");

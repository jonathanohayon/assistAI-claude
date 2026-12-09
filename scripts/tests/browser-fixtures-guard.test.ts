// Guards the browser suites' fixtures and code (scripts/tests/browser/): the
// repo is PUBLIC, so nothing there may look like a real phone number or name a
// domain other than example.com / example.org / *.test / localhost.
// Presence control first: planted violations (one per pattern, in a planted
// file) must each be reported by the same scan, else the guard proves nothing.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(__dirname, "..", "..");
const DIR = path.join(root, "scripts", "tests", "browser");

/** Allowed: example.com / example.org and their subdomains, *.test, localhost, loopback. */
function domainAllowed(d: string): boolean {
  const h = d.toLowerCase().replace(/\.$/, "");
  return (
    /(^|\.)example\.(com|org)$/.test(h) ||
    /(^|\.)[a-z0-9-]+\.test$/.test(h) ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h === "127.0.0.1"
  );
}

// Reserved, never-assigned ranges that a fixture may use.
const RESERVED_PHONE = [/^\+?1555 ?01\d\d$/, /^\+?3319900\d{4}$/];

const PATTERNS: { name: string; re: RegExp }[] = [
  // International form: + then 8 to 15 digits, separators allowed.
  { name: "E.164", re: /\+\d(?:[\s().-]?\d){7,14}/g },
  // Israeli national form: 0 + mobile 5x / 7x or a 1-digit area code, 7 digits after.
  { name: "Israeli", re: /(?<![\d-])0(?:5\d|7\d|[2-489])[\s-]?\d{3}[\s-]?\d{4}(?![\d-])/g },
  // French national form: 0[1-9] then four pairs.
  { name: "French", re: /(?<![\d-])0[1-9](?:[\s.-]?\d{2}){4}(?![\d-])/g },
];

const HOSTS: RegExp[] = [
  // An e-mail's domain (also a doubled @, as in a deliberately invalid address).
  /[A-Za-z0-9._%+-]*@+((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g,
  // A URL's host.
  /[a-z][a-z0-9+.-]*:\/\/(?:[^/\s@"'`]*@)?((?:[A-Za-z0-9-]+\.)*[A-Za-z0-9-]+)/g,
  // A bare www. host.
  /\b(www\.(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g,
];

type Finding = { file: string; what: string; text: string };

function scanText(file: string, text: string): Finding[] {
  const out: Finding[] = [];
  for (const { name, re } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      const digits = m[0].replace(/[^\d+]/g, "");
      if (RESERVED_PHONE.some((r) => r.test(digits))) continue;
      out.push({ file, what: `phone (${name})`, text: m[0] });
    }
  }
  for (const re of HOSTS) {
    for (const m of text.matchAll(re)) {
      if (!domainAllowed(m[1])) out.push({ file, what: "domain", text: m[1] });
    }
  }
  return out;
}

function scanDir(dir: string): { files: string[]; findings: Finding[] } {
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(sql|ts|json|md|csv|txt|html)$/.test(e.name))
    .map((e) => path.join(e.parentPath ?? (e as unknown as { path: string }).path, e.name));
  return { files, findings: files.flatMap((f) => scanText(path.relative(dir, f), readFileSync(f, "utf8"))) };
}

// 1. Presence control: one planted violation per pattern, in a planted file.
const PLANTED: [string, string][] = [
  ["phone (E.164)", "+44 20 0000 0000"],
  ["phone (Israeli)", "054-000-0000"],
  ["phone (French)", "06 00 00 00 00"],
  ["domain", "owner@mail.invalid-real.fr"],
  ["domain", "https://www.some-real-site.net/path"],
];
{
  const tmp = mkdtempSync(path.join(os.tmpdir(), "browser-fixtures-guard-"));
  try {
    writeFileSync(path.join(tmp, "planted.sql"), PLANTED.map(([, s]) => `-- ${s}`).join("\n"));
    const { files, findings } = scanDir(tmp);
    assert.equal(files.length, 1);
    for (const [what, s] of PLANTED) {
      assert.ok(
        findings.some((f) => f.what === what && s.includes(f.text.replace(/^www\./, "www."))),
        `presence: the guard missed the planted ${what} «${s}» (found: ${JSON.stringify(findings)})`,
      );
    }
    console.log(`ok: presence: every planted violation is reported (${findings.length} findings for ${PLANTED.length} plants)`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// 2. The allowed forms stay allowed (no false alarm on what the suites use).
{
  const fine = "browser-01@example.com https://probe-ws.example.com/x http://localhost:3975/fr contact@@example.com a@b.example.org x@y.test +1 555 0123";
  assert.deepEqual(scanText("fine", fine), []);
  console.log("ok: example.com / example.org / .test / localhost addresses and a reserved test number are allowed");
}

// 3. The real tree: the seed beside the suites, the suites, the helpers, the README.
{
  const { files, findings } = scanDir(DIR);
  assert.ok(files.some((f) => f.endsWith(path.join("fixtures", "seed.sql"))), "the seed must be scanned");
  assert.ok(files.length >= 4, `expected the seed + the suites, scanned ${files.length} files`);
  assert.deepEqual(findings, [], `real-looking data in scripts/tests/browser:\n${findings.map((f) => `  ${f.file}: ${f.what} «${f.text}»`).join("\n")}`);
  console.log(`ok: ${files.length} files under scripts/tests/browser (seed included): no real-looking phone number, only example.com / example.org / .test / localhost`);
}

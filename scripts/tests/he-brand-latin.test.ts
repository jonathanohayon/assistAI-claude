// Hebrew writes the brand "Tamara" in Latin letters, never "תמרה"
// (Jonathan's rule, 24/11). Repo-wide guard: every tracked file that can
// produce product text (messages/*.json, lib/**, app/** incl. API routes,
// components/**, e-mail / WhatsApp templates, scripts, fixtures...) is
// scanned, with any Hebrew prefix ("ל", "ש", "ב", "ו", "מ" ...), and fails on
// a "תמרה" that is not in the explicit allow-list below.
//
// Not scanned: docs/ and *.md (not product text), and scripts/tests/**/*.ts
// (test code: it names the forbidden spelling to assert the rule, or uses it
// as a mock agent name in inputs). Test FIXTURES (.json etc.) are scanned:
// they record rendered product text.
// Tracked and untracked-not-ignored files are both scanned (a new file
// fails before it is even added). Mock data only.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const FORBIDDEN = /תמרה/;

// Explicit allow-list, one entry per file:line, each with the reason.
// The occurrence must still be on that exact line (a stale entry fails too).
// (Empty since the old /api/v1/demo-agent route was deleted; the sample agent
// that replaced it, lib/sample-agent.ts, names no brand in Hebrew.)
const ALLOW: { file: string; line: number; reason: string }[] = [];

const isScanned = (f: string) =>
  !f.startsWith("docs/") &&
  !f.endsWith(".md") &&
  !(f.startsWith("scripts/tests/") && /\.(ts|tsx|mts|mjs|js)$/.test(f)) &&
  !/\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|mp3|wav|ogg|pdf|zip)$/i.test(f);

const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter(Boolean)
  .filter(isScanned);
assert.ok(files.includes("messages/he.json"), "the scan covers messages/he.json");
assert.ok(files.includes("lib/marketing/landings/connect.ts"), "the scan covers the landings");
assert.ok(files.includes("app/api/public/agent-test/route.ts"), "the scan covers app/api routes");
assert.ok(files.includes("lib/sample-agent.ts"), "the scan covers the sample agent's Hebrew script");

const allowed = new Set(ALLOW.map((a) => `${a.file}:${a.line}`));
const hits: string[] = [];
const seenAllowed = new Set<string>();
for (const f of files) {
  let text: string;
  try {
    text = readFileSync(path.join(ROOT, f), "utf8");
  } catch {
    continue; // deleted in the working tree
  }
  if (!FORBIDDEN.test(text)) continue;
  text.split("\n").forEach((l, i) => {
    if (!FORBIDDEN.test(l)) return;
    const at = `${f}:${i + 1}`;
    if (allowed.has(at)) seenAllowed.add(at);
    else hits.push(`${at}  ${l.trim().slice(0, 120)}`);
  });
}

assert.deepEqual(hits, [], `Hebrew must write "Tamara" in Latin, not "תמרה":\n${hits.join("\n")}`);
for (const a of ALLOW)
  assert.ok(seenAllowed.has(`${a.file}:${a.line}`), `stale allow-list entry ${a.file}:${a.line} (${a.reason})`);

console.log(`he-brand-latin: ${files.length} files scanned, ${ALLOW.length} allow-listed spoken line(s)`);

// Hebrew spells "e-mail" one way: « מייל » (VP decision, 10/12: one HE screen
// showed « כתובת האימייל » next to « כתובת המייל »). Repo-wide guard, same scan
// as he-brand-latin: every tracked or untracked-not-ignored file that can
// produce product text (messages/*.json, lib/**, app/**, components/**, e-mail
// templates, fixtures...) fails on « אימייל » / « אי-מייל » / « אי מייל », with
// any Hebrew prefix (« האימייל », « באימייל », « לאימייל »...) and the plural.
//
// Not scanned: docs/ and *.md (not product text), and scripts/tests/**/*.ts
// (test code: it names the forbidden spelling to assert the rule). Test
// FIXTURES (.json etc.) are scanned: they record rendered product text.
// No formal / legal page uses « דואר אלקטרוני » today, so the allow-list is
// empty; a formal-register exception goes here with its reason.
// Mock data only.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const FORBIDDEN = /אי[-\s־]?מייל/;

// Explicit allow-list, one entry per file:line, each with the reason.
// The occurrence must still be on that exact line (a stale entry fails too).
const ALLOW: { file: string; line: number; reason: string }[] = [];

const isScanned = (f: string) =>
  !f.startsWith("docs/") &&
  !f.endsWith(".md") &&
  !(f.startsWith("scripts/tests/") && /\.(ts|tsx|mts|mjs|js)$/.test(f)) &&
  !/\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|mp3|wav|ogg|pdf|zip)$/i.test(f);

function hitsIn(file: string, text: string): string[] {
  if (!FORBIDDEN.test(text)) return [];
  const out: string[] = [];
  text.split("\n").forEach((l, i) => {
    if (FORBIDDEN.test(l)) out.push(`${file}:${i + 1}  ${l.trim().slice(0, 120)}`);
  });
  return out;
}

// ── 1. The matcher: every forbidden variant is caught, « מייל » is not ──────
for (const bad of ["אימייל", "כתובת האימייל", "באימייל", "לאימייל", "אימיילים", "אי-מייל", "אי מייל", "אי־מייל"])
  assert.ok(FORBIDDEN.test(bad), `the guard catches « ${bad} »`);
for (const ok of ["מייל", "כתובת המייל", "במייל", "מיילים", "לאימות כתובת המייל"])
  assert.ok(!FORBIDDEN.test(ok), `the guard lets « ${ok} » through`);
console.log("  ✓ 1. matcher: all variants of « אימייל » caught; « מייל » forms pass");

// ── 2. The repo scan ────────────────────────────────────────────────────────
const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter(Boolean)
  .filter(isScanned);
assert.ok(files.includes("messages/he.json"), "the scan covers messages/he.json");
assert.ok(files.includes("scripts/tests/fixtures/site4-reception-emails.json"), "the scan covers the e-mail fixtures");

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
  for (const h of hitsIn(f, text)) {
    const at = h.split("  ")[0];
    if (allowed.has(at)) seenAllowed.add(at);
    else hits.push(h);
  }
}

assert.deepEqual(hits, [], `Hebrew writes « מייל », not « אימייל »:\n${hits.join("\n")}`);
for (const a of ALLOW)
  assert.ok(seenAllowed.has(`${a.file}:${a.line}`), `stale allow-list entry ${a.file}:${a.line} (${a.reason})`);
console.log(`  ✓ 2. ${files.length} files scanned, no « אימייל » (${ALLOW.length} allow-listed)`);

// ── 3. Probe: a planted occurrence in the real he.json goes red ──────────────
{
  const he = readFileSync(path.join(ROOT, "messages/he.json"), "utf8");
  const planted = he.replace("כתובת המייל אינה תקינה.", "כתובת האימייל אינה תקינה.");
  assert.notEqual(planted, he, "the probe found its anchor sentence");
  const caught = hitsIn("messages/he.json", planted);
  assert.equal(caught.length, 1, "the planted « האימייל » is reported");
}
console.log("  ✓ 3. probe: a planted « האימייל » in he.json is reported");

console.log("he-email-spelling: all checks passed");

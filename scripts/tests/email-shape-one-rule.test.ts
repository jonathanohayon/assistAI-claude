// lib/email-shape.ts isEmailShaped is the ONE email-shape rule. Three copies
// of the same regex were folded into it, with NO behaviour change:
//   1. app/[locale]/dashboard/config/formatting.ts `EMAIL_RE` (exported, no
//      importer anywhere: removed; tsc proves nothing imported it);
//   2. lib/business.ts sanitizeBusinessConfig (identity.email: trimmed and cut
//      to 160 chars by the sanitizer BEFORE the check, unchanged);
//   3. lib/email-test/policy.ts isWellFormedEmail (trims first and keeps its
//      254-char cap at the call site).
// isEmailShaped does NOT trim: each call site keeps its own normalisation.
//
// Proof: a parity table per site, the OLD expression (the literal regex, kept
// here as the reference) against the new call. The comparison is probed first:
// it must detect planted differences. A source guard (the backstop) then
// checks the literal regex lives only in lib/email-shape.ts and this file.
// No DB. Run with:  npx tsx scripts/tests/email-shape-one-rule.test.ts
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import * as formatting from "../../app/[locale]/dashboard/config/formatting";
import { sanitizeBusinessConfig } from "../../lib/business";
import { isEmailShaped } from "../../lib/email-shape";
import { isWellFormedEmail } from "../../lib/email-test/policy";

// The reference: the literal regex every old copy used, character for character.
const OLD_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const local = (n: number) => "a".repeat(n);
// A valid address of exactly n characters ("<local>@example.com").
const ofLength = (n: number) => `${local(n - "@example.com".length)}@example.com`;

const INPUTS: string[] = [
  "contact@example.com",
  "x@y.z",
  "Contact@Example.COM",
  "",
  " ",
  "   ",
  " contact@example.com", // leading space
  "contact@example.com ", // trailing space
  " contact@example.com ",
  "\tcontact@example.com\n",
  "a b@example.com", // space inside
  "contact@exa mple.com",
  "a@b@c.de", // two @
  "contact@@example.com",
  "contact@example", // no dot after @
  "a@b",
  "a@b.", // trailing dot
  "a@.b",
  "contact.example.com", // no @
  "@example.com",
  "contact@",
  "josé@exemple.fr", // unicode local part
  "用户@例子.广告", // unicode domain
  "a b@example.com", // non-breaking space inside (\s matches it)
  " contact@example.com", // non-breaking space around (trim removes it)
  "contact@example.com​", // zero-width space (neither \s nor trimmed)
  ofLength(159),
  ofLength(160),
  ofLength(161), // the business sanitizer cuts to 160 first
  ofLength(253),
  ofLength(254), // the policy cap
  ofLength(255),
  ` ${ofLength(254)} `, // 254 once trimmed
];

/** Throws on the first input where the two functions disagree. */
function assertParity<T>(site: string, inputs: string[], oldFn: (v: string) => T, newFn: (v: string) => T): void {
  for (const v of inputs) {
    assert.deepEqual(newFn(v), oldFn(v), `${site} differs on ${JSON.stringify(v)}`);
  }
}

// ── The old expression at each site (the reference implementations) ─────────
// Site 2: lib/business.ts before the change (trim(raw, 160) then the regex).
const oldBusinessEmail = (raw: string): string => {
  const email = raw.trim().slice(0, 160);
  return email.length === 0 || OLD_EMAIL_RE.test(email) ? email : "";
};
const newBusinessEmail = (raw: string): string =>
  sanitizeBusinessConfig({ identity: { name: "", tagline: "", email: raw } }).identity.email;

// Site 3: lib/email-test/policy.ts isWellFormedEmail before the change.
const oldWellFormed = (raw: unknown): boolean => {
  if (typeof raw !== "string") return false;
  const v = raw.trim();
  return v.length > 0 && v.length <= 254 && OLD_EMAIL_RE.test(v);
};

// ── Probe first: the comparison detects planted differences ─────────────────
const detects = (fn: () => void) => assert.throws(fn, assert.AssertionError);
// A different rule (no dot required after @).
detects(() => assertParity("probe rule", INPUTS, (v) => OLD_EMAIL_RE.test(v), (v) => /^[^\s@]+@[^\s@]+$/.test(v)));
// A trimming rule (isEmailShaped must not trim).
detects(() => assertParity("probe trim", INPUTS, (v) => OLD_EMAIL_RE.test(v), (v) => OLD_EMAIL_RE.test(v.trim())));
// The policy cap off by one (253 / 255).
detects(() => assertParity("probe cap 253", INPUTS, oldWellFormed, (v) => { const t = v.trim(); return t.length > 0 && t.length <= 253 && isEmailShaped(t); }));
detects(() => assertParity("probe cap 255", INPUTS, oldWellFormed, (v) => { const t = v.trim(); return t.length > 0 && t.length <= 255 && isEmailShaped(t); }));
// The policy without its trim.
detects(() => assertParity("probe policy no trim", INPUTS, oldWellFormed, (v) => v.length > 0 && v.length <= 254 && isEmailShaped(v)));
// The business sanitizer without its 160 cut, or without its trim.
detects(() => assertParity("probe business no cut", INPUTS, oldBusinessEmail, (v) => { const e = v.trim(); return e.length === 0 || isEmailShaped(e) ? e : ""; }));
detects(() => assertParity("probe business no trim", INPUTS, oldBusinessEmail, (v) => { const e = v.slice(0, 160); return e.length === 0 || isEmailShaped(e) ? e : ""; }));

// ── Parity: the shared rule, and each folded site ───────────────────────────
// Site 1 (formatting.ts EMAIL_RE) was the bare regex: its parity is the rule's.
assertParity("isEmailShaped vs the old regex", INPUTS, (v) => OLD_EMAIL_RE.test(v), isEmailShaped);
assert.equal("EMAIL_RE" in formatting, false, "formatting.ts no longer exports its own EMAIL_RE");
assertParity("lib/business.ts identity.email", INPUTS, oldBusinessEmail, newBusinessEmail);
assertParity("lib/email-test/policy.ts isWellFormedEmail", INPUTS, oldWellFormed, isWellFormedEmail);
for (const nonString of [undefined, null, 42, {}, ["a@b.co"]]) {
  assert.equal(isWellFormedEmail(nonString), oldWellFormed(nonString), `isWellFormedEmail on ${JSON.stringify(nonString)}`);
}
// The table really reaches both sides of every cap.
assert.equal(isWellFormedEmail(ofLength(254)), true, "254 chars pass the policy");
assert.equal(isWellFormedEmail(ofLength(255)), false, "255 chars fail the policy");
assert.equal(newBusinessEmail(ofLength(161)), ofLength(161).slice(0, 160), "161 chars are cut to 160 before the check");

// ── Source guard (backstop): the literal lives only in the rule's module ────
const ROOT = path.resolve(__dirname, "..", "..");
const LITERAL = String.raw`[^\s@]+@[^\s@]+\.[^\s@]+`;
const ALLOWED = new Set(["lib/email-shape.ts", "scripts/tests/email-shape-one-rule.test.ts"]);
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "coverage", "dist", "out"]);
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out);
    } else if (e.isFile() && CODE.test(e.name)) {
      out.push(path.relative(ROOT, path.join(dir, e.name)).split(path.sep).join("/"));
    }
  }
}
const files: string[] = [];
walk(ROOT, files);
assert.ok(files.includes("lib/email-shape.ts"), "the walk reaches lib/");
assert.ok(files.includes("app/[locale]/dashboard/config/formatting.ts"), "the walk reaches app/");
const holders = files.filter((f) => readFileSync(path.join(ROOT, f), "utf8").includes(LITERAL));
assert.ok(holders.includes("lib/email-shape.ts"), "the guard sees the rule's own copy (it can see a copy)");
assert.deepEqual(holders.filter((f) => !ALLOWED.has(f)), [], "the email-shape regex is copied outside lib/email-shape.ts");

console.log("email-shape-one-rule: ok");

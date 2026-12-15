// GUARD (VP 15/12): no `<AnimatePresence mode="wait">` around a view that carries state the user must
// see (an error, a result, a next step). On WebKit (Safari), when the keyed child flips again shortly
// after its enter started, the exit never reports completion, so the NEXT view never mounts. The
// scan wizard stayed on « Chargement du site… » after a fast 429 (proven on WebKit; fixed in
// website-scan-wizard.tsx). Purely decorative rotations may keep it: each one is allow-listed WITH its
// reason, and an entry that no longer matches is RED (the list only shrinks).
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..", "..");
const SCANNED = ["app", "components"];

/** Allowed (decorative, no user state), file → reason. */
const ALLOWED: Record<string, string> = {
  "components/marketing/FeatureBento.tsx": "the marketing bento's rotating greeting: decorative, carries no state the visitor must see",
};

/** `<AnimatePresence … mode="wait" …>` in CODE (comments stripped first). */
export function waitSites(source: string): number {
  const code = source.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  return (code.match(/<AnimatePresence\b[^>]*\bmode\s*=\s*(?:"wait"|'wait'|\{\s*["']wait["']\s*\})/g) ?? []).length;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|jsx)$/.test(name)) out.push(p);
  }
  return out;
}

const files = SCANNED.flatMap((d) => walk(path.join(root, d)));
assert.ok(files.length > 100, `presence: the scan reads the app's components (${files.length} files)`);

const hits = files
  .map((f) => ({ rel: path.relative(root, f), n: waitSites(readFileSync(f, "utf8")) }))
  .filter((h) => h.n > 0);
const offenders = hits.filter((h) => !(h.rel in ALLOWED));
assert.deepEqual(offenders.map((h) => h.rel), [], `AnimatePresence mode="wait" around a view that may carry state: ${offenders.map((h) => h.rel).join(", ")}`);
for (const rel of Object.keys(ALLOWED)) {
  assert.ok(hits.some((h) => h.rel === rel), `stale allow-list entry (no mode="wait" there any more, remove it): ${rel}`);
}
console.log(`✓ no AnimatePresence mode="wait" outside the allow-list (${files.length} files; allowed: ${Object.keys(ALLOWED).join(", ")})`);

// The sensor, proven: the real forms are caught; comments and other modes are not.
assert.equal(waitSites(`<AnimatePresence mode="wait">`), 1, "mutant: the plain form is caught");
assert.equal(waitSites(`<AnimatePresence initial={false} mode={"wait"}>`), 1, "mutant: the braced form is caught");
assert.equal(waitSites(`<AnimatePresence\n  mode='wait'\n>`), 1, "mutant: a multi-line form is caught");
assert.equal(waitSites(`{/* not <AnimatePresence mode="wait"> */}`), 0, "a JSX comment is not a site");
assert.equal(waitSites(`// <AnimatePresence mode="wait">`), 0, "a line comment is not a site");
assert.equal(waitSites(`<AnimatePresence mode="sync">`), 0, "another mode is not a site");
assert.equal(waitSites(`<AnimatePresence initial={false}>`), 0, "no mode is not a site");
// The wizard's old block put back → RED.
const wizard = readFileSync(path.join(root, "app/[locale]/dashboard/website-scan-wizard.tsx"), "utf8");
assert.equal(waitSites(wizard), 0, "the scan wizard has no mode=\"wait\"");
assert.equal(waitSites(wizard + `\n<AnimatePresence mode="wait">{null}</AnimatePresence>`), 1, "mutant: the wizard's old wrapper back is caught");
console.log("✓ the sensor: 3 forms caught; comments / other modes / no mode not flagged; the wizard's old wrapper back → caught");

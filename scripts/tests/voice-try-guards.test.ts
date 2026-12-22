// SOURCE GUARDS for the vox try account's inert places that have NO
// behavioural DB case (#669 / #678): each must use THE ONE predicate
// (lib/voice-try/predicate.ts notTryAccount / lib/voice-try/ids.ts
// isTryAccount), keyed on the fixed id. Guarded, not exercised:
//   - app/admin/page.tsx: the users list, its tiles and site counts (a server
//     component: no render in the suites);
//   - lib/connectors/numbers.ts: the number CLAIM's account read (a claim
//     needs a signed offer), and the propose read;
//   - app/api/cron/appointment-reminders/route.ts: the tenants query (the
//     cron needs Google).
// Every check first proves it catches a mutant (the predicate removed).
// Run with:  npx tsx scripts/tests/voice-try-guards.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const PREDICATE_IMPORT = /import \{ notTryAccount \} from "@\/lib\/voice-try\/predicate";/;

/** The statement (up to its `;`) that starts at the i-th match of `anchor`. */
function statementsAt(src: string, anchor: RegExp): string[] {
  const out: string[] = [];
  const re = new RegExp(anchor.source, "g");
  for (let m = re.exec(src); m; m = re.exec(src)) {
    // Back to the start of the statement (the previous `;` or `{`), forward to its `;`.
    const start = Math.max(src.lastIndexOf(";", m.index), src.lastIndexOf("{\n", m.index)) + 1;
    const end = src.indexOf(";", m.index);
    out.push(src.slice(start, end));
  }
  return out;
}
const guarded = (stmt: string) => /notTryAccount\(users\.id\)/.test(stmt);

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok - ${name}`);
}

test("app/admin/page.tsx: EVERY users read (the list, its tiles, the site counts) carries notTryAccount(users.id)", () => {
  const src = read("app/admin/page.tsx");
  assert.match(src, PREDICATE_IMPORT);
  const reads = statementsAt(src, /\.from\(users\)/);
  assert.equal(reads.length, 2, "the two reads (every account, the filtered list)");
  for (const r of reads) assert.ok(guarded(r), r);
  // The sensor catches a mutant.
  const mutant = src.replace(/\n\s*\.where\(notTryAccount\(users\.id\)\)/, "");
  assert.ok(statementsAt(mutant, /\.from\(users\)/).some((r) => !guarded(r)), "mutant (predicate removed) is caught");
});

test("lib/connectors/numbers.ts: the CLAIM's locked account read and the propose read carry notTryAccount(users.id)", () => {
  const src = read("lib/connectors/numbers.ts");
  assert.match(src, PREDICATE_IMPORT);
  const claim = statementsAt(src, /\.select\(NUMBER_RULE_ACCOUNT_PICK\)/);
  assert.equal(claim.length, 1, "the claim's account read (FOR UPDATE)");
  assert.ok(guarded(claim[0]) && /\.for\("update"\)/.test(claim[0]), claim[0]);
  // The page's read of the same rule (never the try account either).
  const availability = read("lib/connectors/number-availability.ts");
  assert.match(availability, PREDICATE_IMPORT);
  const reads = statementsAt(availability, /\.select\(NUMBER_RULE_ACCOUNT_PICK\)/);
  assert.equal(reads.length, 1, "the availability's account read");
  assert.ok(guarded(reads[0]), reads[0]);
  const propose = statementsAt(src, /const \[account\] = await db\.select\(\{ site: users\.site \}\)\.from\(users\)/);
  assert.equal(propose.length, 1, "the propose read");
  assert.ok(guarded(propose[0]), propose[0]);
  const mutant = src.replace(/and\(eq\(users\.id, a\.userId\), notTryAccount\(users\.id\)\)\)\n\s*\.for\("update"\)/, 'eq(users.id, a.userId))\n        .for("update")');
  assert.notEqual(mutant, src, "the mutant differs");
  assert.ok(!guarded(statementsAt(mutant, /trialRestartedAt: users\.trialRestartedAt \}\)/)[0]), "mutant (predicate removed) is caught");
});

test("app/api/cron/appointment-reminders/route.ts: the tenants query carries notTryAccount(users.id)", () => {
  const src = read("app/api/cron/appointment-reminders/route.ts");
  assert.match(src, PREDICATE_IMPORT);
  const q = statementsAt(src, /\.innerJoin\(users, eq\(users\.id, agentConfigs\.userId\)\)/);
  assert.equal(q.length, 1);
  assert.ok(guarded(q[0]), q[0]);
  const mutant = src.replace(/\n\s*\/\/ Never the vox try account \(#669\)\.\n\s*notTryAccount\(users\.id\),/, "");
  assert.notEqual(mutant, src);
  assert.ok(!guarded(statementsAt(mutant, /\.innerJoin\(users, eq\(users\.id, agentConfigs\.userId\)\)/)[0]), "mutant caught");
});

test("ONE predicate keyed on the fixed id: notTryAccount / isTryAccount read TRY_ACCOUNT_ID; no code outside lib/voice-try names the try e-mail", () => {
  assert.match(read("lib/voice-try/predicate.ts"), /IS DISTINCT FROM \$\{TRY_ACCOUNT_ID\}::uuid/);
  assert.match(read("lib/voice-try/ids.ts"), /id\.toLowerCase\(\) === TRY_ACCOUNT_ID/);
  const offenders: string[] = [];
  let scanned = 0;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) {
        scanned++;
        const rel = relative(ROOT, p);
        if (!rel.startsWith("lib/voice-try/") && /voice-try@aitamara\.invalid|TRY_ACCOUNT_EMAIL/.test(readFileSync(p, "utf8"))) offenders.push(rel);
      }
    }
  };
  for (const d of ["app", "lib", "components"]) walk(join(ROOT, d));
  assert.ok(scanned > 400, "the scan read the tree");
  assert.deepEqual(offenders, [], "nothing keys on the e-mail");
  // The sensor sees a planted name.
  assert.ok(/voice-try@aitamara\.invalid|TRY_ACCOUNT_EMAIL/.test(read("lib/voice-try/account.ts")), "presence: the account module names it");
});

console.log(`voice-try-guards: ${passed} ok`);

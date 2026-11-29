// The drizzle journal's order (a real prod trap). drizzle applies a migration
// only when its journal `when` is greater than the created_at of the latest
// applied one (drizzle-orm pg-core/dialect.js migrate: `order by created_at
// desc limit 1`, then `created_at < folderMillis`): an entry whose `when` is
// not above EVERY earlier one is SILENTLY SKIPPED on a database that already
// has the earlier ones. This pins, for drizzle/meta/_journal.json:
//   - the entries' idx run 0..n, contiguous, in order;
//   - each tag has its drizzle/<tag>.sql file, whose numeric prefix == idx;
//   - `when` STRICTLY increases with idx (above the max of every earlier entry);
//   - every drizzle/*.sql file has a journal entry.
// Two HISTORICAL entries break the order (0014, 0016: a `when` below the
// previous entry's). They are frozen below, never to be edited: changing an
// applied migration's `when` would desync drizzle's ledger. A fresh database
// applies them (nothing applied yet). No new exception may be added.
// Run with:  npx tsx scripts/tests/drizzle-journal-order.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DIR = new URL("../../drizzle/", import.meta.url).pathname;
type Entry = { idx: number; when: number; tag: string };
const journal = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Entry[] };
const entries = journal.entries;
/** Frozen: historical, already applied. The list may only shrink, never grow. */
const HISTORICAL_OUT_OF_ORDER: Record<string, number> = {
  "0014_add_personality_column": 1778768732162,
  "0016_flashy_jamie_braddock": 1778804615948,
};
assert.ok(entries.length > 0, "the journal has entries");

entries.forEach((e, i) => {
  assert.equal(e.idx, i, `entry #${i} has idx ${e.idx} (contiguous 0..n)`);
  assert.ok(typeof e.tag === "string" && e.tag.length > 0, `entry ${i}: a tag`);
  assert.ok(existsSync(join(DIR, `${e.tag}.sql`)), `entry ${i}: drizzle/${e.tag}.sql exists`);
  const prefix = /^(\d+)_/.exec(e.tag);
  assert.ok(prefix, `entry ${i}: the tag ${e.tag} has a numeric prefix`);
  assert.equal(Number(prefix![1]), e.idx, `entry ${i}: the file prefix ${prefix![1]} == idx`);
  assert.ok(Number.isInteger(e.when) && e.when > 0, `entry ${i}: a positive integer when`);
  if (i > 0 && !(e.tag in HISTORICAL_OUT_OF_ORDER)) {
    const max = Math.max(...entries.slice(0, i).map((x) => x.when));
    assert.ok(
      e.when > entries[i - 1].when && e.when > max,
      `${e.tag}: when ${e.when} must be > every earlier entry's (max ${max}, previous ${entries[i - 1].tag} ${entries[i - 1].when}), else drizzle silently skips it`,
    );
  }
});
// The exceptions are exactly the historical ones, unchanged.
for (const [tag, when] of Object.entries(HISTORICAL_OUT_OF_ORDER)) {
  const e = entries.find((x) => x.tag === tag);
  assert.ok(e, `${tag} is still in the journal`);
  assert.equal(e!.when, when, `${tag}'s when is frozen (an applied migration is never re-dated)`);
  const i = entries.indexOf(e!);
  assert.ok(e!.when <= entries[i - 1].when, `${tag} is really out of order (else drop it from the exceptions)`);
}
// The trap itself, on a mock journal: a `when` below an earlier one is caught.
{
  const bad = [{ when: 10 }, { when: 30 }, { when: 20 }];
  const caught = bad.some((e, i) => i > 0 && !(e.when > Math.max(...bad.slice(0, i).map((x) => x.when))));
  assert.ok(caught, "the rule catches an out-of-order when");
}

const tags = new Set(entries.map((e) => e.tag));
const sqlFiles = readdirSync(DIR).filter((f) => f.endsWith(".sql"));
for (const f of sqlFiles) assert.ok(tags.has(f.replace(/\.sql$/, "")), `drizzle/${f} has a journal entry`);
assert.equal(sqlFiles.length, entries.length, "one .sql file per journal entry");

console.log(`drizzle-journal-order: ${entries.length} entries, idx contiguous, tags = files, when strictly increasing except the ${Object.keys(HISTORICAL_OUT_OF_ORDER).length} frozen historical entries (last ${entries.at(-1)!.tag})`);

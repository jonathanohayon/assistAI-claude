// Startup migration log for scripts/migrate.mjs: which migrations THIS run
// applied, read from drizzle's own bookkeeping table before and after
// migrate(). Read-only on the journal and on the table.
//
// Mapping (drizzle-orm 0.x, node_modules/drizzle-orm/migrator.js and
// pg-core/dialect.js): readMigrationFiles sets folderMillis = journal entry
// `when`; the pg dialect inserts ("hash", "created_at") = (sha256 of the SQL,
// folderMillis) into drizzle.__drizzle_migrations (default schema "drizzle",
// table "__drizzle_migrations"; migrate.mjs passes no override). So a row's
// created_at IS its journal entry's `when`.
//
// Every function here may throw; migrate.mjs catches and prints one
// "[migrate] log unavailable: <message>" line, never failing the startup.

import { readFileSync } from "node:fs";

import { notAppliedMigrations } from "../../lib/migration-drift.mjs";
import { EQUIVALENCE_TABLES, equivalenceVerdict, hasEquivalence } from "../../lib/migration-equivalence.mjs";

export const MIGRATIONS_TABLE = "drizzle.__drizzle_migrations";

// Test seam (scripts/tests/migrate-log-db.test.ts): makes the log fail at the
// named phase ("before", "after" or "equivalence"). Ignored when NODE_ENV=production (a
// no-op, not a throw): a startup script must never crash a deploy on a stray
// test env var, and no real fault breaks only the logging (the migrator reads
// the same journal and the same table), so the suite needs this seam.
function testFault(phase) {
  if (process.env.NODE_ENV === "production") return;
  if (process.env.MIGRATE_LOG_TEST_FAULT === phase) {
    throw new Error(`injected test fault (${phase})`);
  }
}

/** The created_at values (as strings) in the bookkeeping table; empty when it does not exist yet. */
export async function readAppliedMillis(sql, phase) {
  testFault(phase);
  const [{ t }] = await sql`select to_regclass(${MIGRATIONS_TABLE})::text as t`;
  if (!t) return new Set();
  const rows = await sql`select created_at from drizzle.__drizzle_migrations`;
  return new Set(rows.map((r) => String(r.created_at)));
}

/** True when one of the not-applied entries has an equivalence entry (lib/migration-equivalence.mjs). */
export function needsEquivalenceColumns(journal, after) {
  return notAppliedMigrations(journal, after).some((e) => hasEquivalence(e.tag));
}

/**
 * The information_schema.columns rows of the equivalence tables (public
 * schema). READ-ONLY. May throw: the caller passes null to notAppliedLines
 * then, which keeps every WARNING (an error never silences).
 */
export async function readEquivalenceColumns(sql) {
  testFault("equivalence");
  const rows = await sql`
    select table_name::text as table_name, column_name::text as column_name, data_type::text as data_type
    from information_schema.columns
    where table_schema = 'public' and table_name in ${sql(EQUIVALENCE_TABLES)}
  `;
  return rows.map((r) => ({ table_name: r.table_name, column_name: r.column_name, data_type: r.data_type }));
}

/** The journal entries ({ tag, when }) in journal order. */
export function readJournal(migrationsFolder) {
  const j = JSON.parse(readFileSync(`${migrationsFolder}/meta/_journal.json`, "utf8"));
  if (!Array.isArray(j?.entries)) throw new Error("journal has no entries");
  return j.entries.map((e) => ({ tag: String(e.tag), when: Number(e.when) }));
}

/**
 * The log lines for one run, given the table's created_at sets before and
 * after migrate(), and migrate()'s wall time in ms (optional).
 *
 * DURATION: drizzle-orm 0.45 exposes NO per-migration hook (pg-core/dialect.js
 * migrate() runs every pending migration in ONE transaction, in a loop, with
 * no callback, and its bookkeeping row has no timestamp), so a per-migration
 * number would be invented. The log gives ONE total for the batch on its own
 * line, "[migrate] applied N migration(s) in <n> ms", after the applied lines
 * and only when this run applied something. It is the whole migrate() call
 * (drizzle's ledger read and its transaction included), not the SQL alone.
 */
export function migrationLogLines(journal, before, after, durationMs) {
  const added = [...after].filter((m) => !before.has(m));
  const addedSet = new Set(added);
  const lines = [];
  const matched = new Set();
  for (const e of journal) {
    const key = String(e.when);
    if (addedSet.has(key)) {
      matched.add(key);
      lines.push(`[migrate] applied ${e.tag} (when ${new Date(e.when).toISOString()})`);
    }
  }
  const unmatched = added.filter((m) => !matched.has(m));
  if (unmatched.length) {
    lines.push(`[migrate] log unavailable: ${unmatched.length} new bookkeeping row(s) match no journal entry`);
  }
  if (added.length > 0 && Number.isFinite(durationMs)) {
    lines.push(`[migrate] applied ${added.length} migration(s) in ${Math.round(durationMs)} ms`);
  }
  if (added.length === 0) {
    const last = journal[journal.length - 1];
    lines.push(`[migrate] up to date (last: ${last ? last.tag : "none"})`);
  }
  return lines;
}

/**
 * One line per journal entry drizzle has not applied (its silent skip), after
 * migrate(): "[migrate] equivalent: <tag> (columns present)" when the tag has
 * a VERIFIED equivalence (lib/migration-equivalence.mjs), else the WARNING
 * (with what failed the verification, for a tag that has an entry).
 * `columns` = readEquivalenceColumns' rows, or null (not read / read failed).
 * @param {ReadonlyArray<{ tag: string, when: number }>} journal
 * @param {ReadonlySet<string>} after
 * @param {ReadonlyArray<{ table_name: string, column_name: string, data_type: string }> | null} [columns]
 * @returns {string[]}
 */
export function notAppliedLines(journal, after, columns = null) {
  return notAppliedMigrations(journal, after).map((e) => {
    const v = equivalenceVerdict(e.tag, columns);
    if (v?.equivalent) return `[migrate] equivalent: ${e.tag} (columns present)`;
    const warning = `[migrate] WARNING not applied: ${e.tag} (when ${new Date(e.when).toISOString()})`;
    return v ? `${warning}; equivalence not verified: ${v.problems.join(", ")}` : warning;
  });
}

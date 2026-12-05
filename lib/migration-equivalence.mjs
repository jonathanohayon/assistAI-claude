// Verified equivalence for EXACTLY three journal tags that drizzle never
// recorded with their journal `when`, although their columns exist in prod.
// Shared by the startup log (scripts/lib/migrate-log.mjs, plain node) and the
// monitor cron (lib/migration-monitor.ts). No import: it runs under bare node
// and in Next. READ-ONLY: callers only read information_schema.columns; no
// ledger rewrite, no write of any kind.
//
// An entry silences ONLY its own tag, and ONLY when every expected column is
// present with the expected data_type. A tag with no entry is reported exactly
// as before. Columns that could not be read (null) never verify anything.
//
// WHY these three (git history, May 2026):
//   - 0013 (27332a76, 2026-05-14) and 0015 (cf98fba7, 2026-05-15) got
//     HAND-WRITTEN FUTURE `when`s (1778780000000 / 1778840000000);
//   - 0014 (added in cf98fba7, `when` 2026-05-14T14:25:32Z) and 0016 (added in
//     b96d72b4, `when` 2026-05-15T00:23:35Z) are OLDER than 0015's `when`, so
//     drizzle's migrator (which only applies entries newer than the last
//     applied one) skipped them silently;
//   - their columns were added by hand instead: 0016's SQL says agent_name was
//     « manually applied »; 0017 (e04b16f0) says « added manually 2026-05-19
//     via direct psql »; 0014's personality has no note (inferred: the same
//     manual path, or `db:push`);
//   - 6b88f4ed (2026-05-25) inserted ledger rows for 0016 + 0017 BY HAND into
//     drizzle.__drizzle_migrations, with a created_at (inferred) different
//     from the journal `when`, so the not-applied check still names them.
// The expected data types are asserted against a FRESH migrate of the real
// SQL by scripts/tests/migrate-log-db.test.ts, so they cannot drift.

/**
 * @typedef {{ table: string, column: string, dataType: string }} ExpectedColumn
 * @typedef {{ why: string, columns: ReadonlyArray<ExpectedColumn> }} Equivalence
 * @typedef {{ table_name: string, column_name: string, data_type: string }} ColumnRow
 */

/** @type {Readonly<Record<string, Equivalence>>} */
export const MIGRATION_EQUIVALENCES = Object.freeze({
  // 0014: added in cf98fba7 with a `when` older than 0015's hand-written
  // future `when` (cf98fba7) → skipped by drizzle; personality added by hand
  // (no note; inferred manual psql or db:push).
  "0014_add_personality_column": Object.freeze({
    why: "cf98fba7: `when` older than 0015's hand-written future `when` -> skipped; personality added by hand (inferred)",
    columns: Object.freeze([Object.freeze({ table: "agent_configs", column: "personality", dataType: "jsonb" })]),
  }),
  // 0016: added in b96d72b4 with a `when` older than 0015's (cf98fba7) →
  // skipped; its SQL says agent_name was « manually applied »; 6b88f4ed then
  // inserted its ledger row by hand with a created_at ≠ the journal `when`.
  "0016_flashy_jamie_braddock": Object.freeze({
    why: "b96d72b4: `when` older than 0015's hand-written future `when` -> skipped; columns « manually applied »; ledger row inserted by hand in 6b88f4ed",
    columns: Object.freeze([
      Object.freeze({ table: "agent_configs", column: "agent_name", dataType: "text" }),
      Object.freeze({ table: "agent_configs", column: "noise_reduction_level", dataType: "integer" }),
    ]),
  }),
  // 0017: e04b16f0; knowledge « added manually 2026-05-19 via direct psql »;
  // 6b88f4ed inserted its ledger row by hand with a created_at ≠ the `when`.
  "0017_add_knowledge_box": Object.freeze({
    why: "e04b16f0: knowledge « added manually 2026-05-19 via direct psql »; ledger row inserted by hand in 6b88f4ed",
    columns: Object.freeze([Object.freeze({ table: "agent_configs", column: "knowledge", dataType: "jsonb" })]),
  }),
});

/** The public tables the equivalence entries read (for the information_schema query). */
export const EQUIVALENCE_TABLES = Object.freeze([
  ...new Set(Object.values(MIGRATION_EQUIVALENCES).flatMap((e) => e.columns.map((c) => c.table))),
]);

/** True when the tag has an equivalence entry. */
export function hasEquivalence(tag) {
  return Object.prototype.hasOwnProperty.call(MIGRATION_EQUIVALENCES, tag);
}

/**
 * The verdict for ONE not-applied tag.
 * @param {string} tag
 * @param {ReadonlyArray<ColumnRow> | null} columns information_schema rows (public schema), or null when the read failed
 * @returns {null | { equivalent: boolean, problems: string[] }} null = no entry (behave as before)
 */
export function equivalenceVerdict(tag, columns) {
  if (!hasEquivalence(tag)) return null;
  if (!columns) return { equivalent: false, problems: ["columns not verified (information_schema read failed)"] };
  const problems = [];
  for (const c of MIGRATION_EQUIVALENCES[tag].columns) {
    const row = columns.find((r) => r.table_name === c.table && r.column_name === c.column);
    if (!row) problems.push(`${c.table}.${c.column} missing`);
    else if (row.data_type !== c.dataType) {
      problems.push(`${c.table}.${c.column} has type ${row.data_type}, expected ${c.dataType}`);
    }
  }
  return { equivalent: problems.length === 0, problems };
}

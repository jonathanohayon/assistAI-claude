// drizzle's silent-skip trap, as one PURE function shared by the startup log
// (scripts/lib/migrate-log.mjs, plain node) and the monitor cron
// (lib/migration-monitor.ts). No import: it runs under bare node and in Next.
//
// drizzle's migrator applies only the journal entries whose `when` is newer
// than the LAST applied row's created_at (= that entry's `when`), so an
// entry whose `when` is older than the last applied one is skipped forever,
// without an error. "Not applied" = a journal `when` absent from
// drizzle.__drizzle_migrations.created_at.

/**
 * The journal entries whose `when` is not in the applied created_at set, in
 * journal order.
 * @param {ReadonlyArray<{ tag: string, when: number }>} journal
 * @param {ReadonlySet<string>} appliedMillis created_at values, as strings
 * @returns {{ tag: string, when: number }[]}
 */
export function notAppliedMigrations(journal, appliedMillis) {
  return journal.filter((e) => !appliedMillis.has(String(e.when)));
}

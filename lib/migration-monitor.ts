// Monitor check for drizzle's silent-skip trap — SERVER-ONLY (lib/db,
// lib/alerts). Every journal entry of THIS deploy whose `when` is not in
// drizzle.__drizzle_migrations.created_at raises one CRITICAL admin alert,
// deduped per tag per UTC day. The comparison is lib/migration-drift.mjs, the
// same one scripts/migrate.mjs logs at startup ("[migrate] WARNING not
// applied"): the startup script is plain node without the app's alert module,
// so the alert is raised here, by the 5-min monitor cron.
// FAIL-OPEN: any error returns { notApplied: [], error } and never fails the tick.

import { sql } from "drizzle-orm";

import journalFile from "@/drizzle/meta/_journal.json";
import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { notAppliedMigrations } from "@/lib/migration-drift.mjs";

const DAY = 24 * 3600_000;

export type MigrationMonitorDeps = {
  now: () => number;
  appliedMillis: () => Promise<Set<string>>;
  journal: () => { tag: string; when: number }[];
  alert: typeof alertAdmins;
};

async function readAppliedMillis(): Promise<Set<string>> {
  const r = (await db.execute(sql`select created_at::text as c from drizzle.__drizzle_migrations`)) as unknown;
  const rows = (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as { c: string }[];
  return new Set(rows.map((x) => String(x.c)));
}

const REAL_DEPS: Readonly<MigrationMonitorDeps> = Object.freeze({
  now: () => Date.now(),
  appliedMillis: readAppliedMillis,
  journal: () => journalFile.entries.map((e) => ({ tag: String(e.tag), when: Number(e.when) })),
  alert: (args: Parameters<typeof alertAdmins>[0]) => alertAdmins(args),
});

let overrides: Partial<MigrationMonitorDeps> | null = null;

/** Test seam: override some deps (null = reset). Throws in production. */
export function setMigrationMonitorDepsForTests(partial: Partial<MigrationMonitorDeps> | null): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("setMigrationMonitorDepsForTests is a test seam: refused in production");
  }
  overrides = partial ? { ...partial } : null;
}

/** The alert dedup key: one per tag per UTC day. */
export function migrationAlertKey(tag: string, now: number): string {
  return `migration_not_applied:${tag}:${new Date(now).toISOString().slice(0, 10)}`;
}

export async function checkMigrationsApplied(): Promise<{ notApplied: string[]; error?: string }> {
  const deps: MigrationMonitorDeps = overrides ? { ...REAL_DEPS, ...overrides } : REAL_DEPS;
  try {
    const missing = notAppliedMigrations(deps.journal(), await deps.appliedMillis());
    const now = deps.now();
    for (const e of missing) {
      await deps.alert({
        key: migrationAlertKey(e.tag, now),
        subject: `Migration NOT applied: ${e.tag}`,
        body:
          `The deployed journal has ${e.tag} (when ${new Date(e.when).toISOString()}), but ` +
          "drizzle.__drizzle_migrations has no row with that created_at.\n" +
          "drizzle skips, silently and forever, an entry whose `when` is older than the last " +
          "applied one: regenerate its `when` (newer than every applied entry) and redeploy.",
        dedupMs: DAY,
        severity: "critical",
      });
    }
    return { notApplied: missing.map((e) => e.tag) };
  } catch (e) {
    console.error("[monitor] migration check failed:", (e as Error).message);
    return { notApplied: [], error: (e as Error).message };
  }
}

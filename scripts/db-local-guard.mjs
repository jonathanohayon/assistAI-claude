// Local-only guard for the HUMAN-RUN npm scripts that write to (or can edit)
// the database at DATABASE_URL: db:push, db:migrate, db:studio, db:seed.
//   node scripts/db-local-guard.mjs <command> [args...]
// Runs <command> only when DATABASE_URL points at this machine (localhost,
// 127.0.0.1, ::1, or a Unix socket path); otherwise exits 1 WITHOUT printing
// the URL. `drizzle-kit push` writes a schema with NO ledger row in
// drizzle.__drizzle_migrations: one likely origin of the May 2026 drift
// (lib/migration-equivalence.mjs).
//
// NEVER on the start / build path: scripts/migrate.mjs (run by package.json
// "start" against the PRODUCTION database) must never import this file
// (scripts/tests/db-local-guard.test.ts checks its import graph).
// db:generate is not guarded: it only writes files under drizzle/.
//
// DATABASE_URL is resolved like drizzle.config.ts and lib/db/seed.ts do:
// the process env first, then .env.local, then .env (dotenv never overrides).

import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { config } from "dotenv";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isLocalHost(h) {
  const host = h.trim().toLowerCase();
  return host.startsWith("/") || LOCAL_HOSTS.has(host);
}

/**
 * True only when every host the URL can connect to is local. Unparseable,
 * empty, multi-host-with-a-remote or `?host=` pointing elsewhere → false.
 */
export function isLocalDatabaseUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return false;
  let u;
  try {
    u = new URL(raw.trim());
  } catch {
    return false;
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") return false;
  // postgres.js / libpq honour a `host` query parameter (socket dir or host list).
  const hostParams = u.searchParams.getAll("host").flatMap((v) => v.split(","));
  if (hostParams.length) {
    if (!hostParams.every(isLocalHost)) return false;
    return u.hostname === "" || u.hostname.split(",").every(isLocalHost);
  }
  if (u.hostname === "") return false;
  return u.hostname.split(",").every(isLocalHost);
}

/**
 * @param {string[]} argv the command and its args
 * @param {{ env: Record<string, string | undefined>, spawn?: typeof spawnSync, log?: (m: string) => void, loadEnvFiles?: () => void }} io
 * @returns {number} the exit code
 */
export function runGuarded(argv, io) {
  const log = io.log ?? ((m) => console.error(m));
  if (!argv.length) {
    log("[db-local-guard] usage: node scripts/db-local-guard.mjs <command> [args...]");
    return 1;
  }
  io.loadEnvFiles?.();
  if (!isLocalDatabaseUrl(io.env.DATABASE_URL)) {
    // Never print the URL: it carries the password.
    log(
      `[db-local-guard] refused: \`${argv.join(" ")}\` only runs against a LOCAL database ` +
        "(DATABASE_URL host localhost / 127.0.0.1 / ::1 or a socket path). DATABASE_URL is " +
        (io.env.DATABASE_URL ? "set to a non-local or unparseable URL (not printed)." : "not set.") +
        " Production schema changes ship as drizzle migrations, applied by scripts/migrate.mjs at startup.",
    );
    return 1;
  }
  const spawn = io.spawn ?? spawnSync;
  const r = spawn(argv[0], argv.slice(1), { stdio: "inherit", env: io.env });
  if (r.error) {
    log(`[db-local-guard] could not run ${argv[0]}: ${r.error.message}`);
    return 1;
  }
  return r.status ?? 1;
}

const isEntry = (() => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isEntry) {
  const code = runGuarded(process.argv.slice(2), {
    env: process.env,
    loadEnvFiles: () => {
      config({ path: ".env.local", quiet: true });
      config({ path: ".env", quiet: true });
    },
  });
  process.exit(code);
}

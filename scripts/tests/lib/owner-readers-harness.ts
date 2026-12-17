// Test harness: runs the REAL owner-facing event readers (dashboard routes,
// lib readers) against a fake database that serves SEEDED event rows, and a
// fake session that is an owner or an admin. Import it FIRST in a test file:
// it redirects lib/db (and auth.ts) before any route module loads.
//
// - select chains on `events` return the seeded rows (projected to the
//   selected fields, as Postgres would); on `users`, the session's own row
//   (role "admin" or "user"); any other table, no row.
// - db.execute (raw SQL) is answered by the test's `execute` hook, given the
//   SQL text (lib/calls/query.ts reads events and calls that way).
// - every select is recorded (table + selected fields) so a test can prove
//   what a reader projects.
// Mock values only; the network is off. Never imports the real database.
import Module from "node:module";
import { join } from "node:path";

const ROOT = new URL("../../../", import.meta.url).pathname;
const REAL_DB = join(ROOT, "lib/db/index.ts");
const REAL_AUTH = join(ROOT, "auth.ts");
const FAKE_DB = join(ROOT, "scripts/tests/lib/owner-readers-fake-db.ts");
const FAKE_AUTH = join(ROOT, "scripts/tests/lib/owner-readers-fake-auth.ts");

const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolve = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const file = resolve.call(this, req, ...rest);
  if (file === REAL_DB) return FAKE_DB;
  if (file === REAL_AUTH) return FAKE_AUTH;
  return file;
};

for (const k of Object.keys(process.env)) {
  if (/^(TWILIO|OPENAI|REALTIME|GOOGLE|GEMINI|XAI|ELEVENLABS|LIVEKIT|RESEND|HYP|WHATSAPP|META|DATABASE|INFRA)_?/.test(k)) delete process.env[k];
}
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

export const OWNER_ID = "11111111-1111-4111-8111-111111111111";
export const ADMIN_ID = "22222222-2222-4222-8222-222222222222";

export interface ProjectionRecord {
  table: string;
  /** The selected field names mapped to the column property they read (null = an SQL expression). */
  fields: Record<string, string | null> | "whole-row";
}

export interface OwnerReadersState {
  session: { id: string; admin: boolean } | null;
  /** Seeded rows of `events`, as Drizzle returns them (camelCase props). */
  events: Record<string, unknown>[];
  /** Answers db.execute(sql): the SQL text → rows. */
  execute: (sqlText: string) => Record<string, unknown>[];
  projections: ProjectionRecord[];
}

const g = globalThis as { __ownerReaders?: OwnerReadersState };
export function state(): OwnerReadersState {
  if (!g.__ownerReaders) g.__ownerReaders = { session: null, events: [], execute: () => [], projections: [] };
  return g.__ownerReaders;
}

export function asOwner() {
  state().session = { id: OWNER_ID, admin: false };
}
export function asAdmin() {
  state().session = { id: ADMIN_ID, admin: true };
}
export function seed(events: Record<string, unknown>[], execute: OwnerReadersState["execute"] = () => []) {
  const s = state();
  s.events = events;
  s.execute = execute;
  s.projections = [];
}

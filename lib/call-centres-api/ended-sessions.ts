// The sessions ended by a sign-out. SERVER-ONLY.
//
// One app_settings row per ended session, `cc_session_ended:<sha256 hex of
// the session id>`: no account, no token. Every renewed copy of a session has
// its id, so they all end together. Times are the database clock. A row is
// kept longer than any session can live, then swept (at most once a minute
// per process; this prefix only).

import { createHash } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";

export const ENDED_SESSION_PREFIX = "cc_session_ended:";
/** Above SESSION_MAX_MS (12 h), with an hour to spare. */
const KEEP_HOURS = 13;

const rowKey = (sessionId: string) => `${ENDED_SESSION_PREFIX}${createHash("sha256").update(sessionId, "utf8").digest("hex")}`;

export async function sessionEnded(sessionId: string): Promise<boolean> {
  const rows = await db.select({ key: appSettings.key }).from(appSettings).where(eq(appSettings.key, rowKey(sessionId))).limit(1);
  return rows.length > 0;
}

/** Throws when the row cannot be written: the session is then NOT ended. */
export async function endSession(sessionId: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO app_settings (key, value, updated_at) VALUES (${rowKey(sessionId)}, '1', now())
    ON CONFLICT (key) DO NOTHING
  `);
  const now = Date.now();
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  void sweepEndedSessions().catch(() => {});
}

const SWEEP_EVERY_MS = 60_000;
let lastSweep = -Infinity;

export async function sweepEndedSessions(): Promise<void> {
  await db.execute(sql`
    DELETE FROM app_settings
     WHERE starts_with(key, ${ENDED_SESSION_PREFIX})
       AND updated_at < now() - make_interval(hours => ${KEEP_HOURS})
  `);
}

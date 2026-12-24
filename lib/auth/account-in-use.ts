// Does this account already hold something? SERVER-ONLY. Asked by the
// verification step (lib/auth/signup-setup.ts), which puts an account back to
// its sign-up seed: only an account that holds NOTHING may go back to it.
//
// In use = an admin, the try account, a paid plan or a card, a connected
// outside service, or one row in ANY table keyed by user_id except the ones a
// sign-up writes by itself. A table added later counts by default.

import { getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";

import type { db } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { TRIAL_PAUSED_STATUS } from "@/lib/trial";
import { isTryAccount } from "@/lib/voice-try/ids";

type Tx = Pick<Parameters<Parameters<typeof db.transaction>[0]>[0], "execute">;

/** Written for every account by the sign-up or the verification themselves. */
const SIGNUP_TABLES: ReadonlySet<PgTable> = new Set<PgTable>([
  schema.passwordResets,
  schema.emailVerifications,
  schema.agentConfigs,
  schema.accountProductTrials,
  schema.productNotifyRequests,
  schema.events,
]);

/** The tables one row of which means "in use". */
export const IN_USE_TABLES: PgTable[] = (Object.values(schema) as unknown[]).filter(
  (t): t is PgTable => is(t, PgTable) && "userId" in t && !SIGNUP_TABLES.has(t),
);

/**
 * True unless the database says that the account holds nothing: an answer that
 * can't be read counts as in use, and an error is thrown (the caller's
 * transaction writes nothing). Ask it with the users row locked.
 */
export async function accountInUse(tx: Tx, userId: string): Promise<boolean> {
  if (isTryAccount(userId)) return true;
  const rowIn = IN_USE_TABLES.map((t) => sql`EXISTS (SELECT 1 FROM ${sql.identifier(getTableName(t))} WHERE user_id = ${userId})`);
  const res = (await tx.execute(sql`
    SELECT (
      u.role <> 'user'
      OR u.subscription_status NOT IN ('trialing', ${TRIAL_PAUSED_STATUS})
      OR u.paid_until IS NOT NULL OR u.subscription_period IS NOT NULL
      OR u.hyp_token IS NOT NULL OR u.card_last4 IS NOT NULL
      OR u.google_refresh_token IS NOT NULL OR u.google_sheet_id <> ''
      OR EXISTS (SELECT 1 FROM agent_configs a WHERE a.user_id = u.id AND jsonb_typeof(a.tools_config) <> 'null')
      OR ${sql.join(rowIn, sql` OR `)}
    ) AS in_use
    FROM users u WHERE u.id = ${userId}
  `)) as unknown as { in_use?: unknown }[] | { rows: { in_use?: unknown }[] };
  const [row] = Array.isArray(res) ? res : res.rows;
  return row?.in_use !== false;
}
